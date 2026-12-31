
import { AsyncLocalStorage } from "node:async_hooks";
const scope = new AsyncLocalStorage<number>();
const recent = new Map<number, number>();
export async function stage<T>(name: string, action: () => Promise<T>): Promise<T> {
  const start = Date.now();
  let ok = false;
  try {
    const result = await action();
    ok = true;
    return result;
  } finally {
    console.info("bot_stage", {update: scope.getStore(), name, ms: Date.now()-start, ok});
  }
}

export async function redisCall<T>(action: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([action(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Redis deadline")), 1200);
    })]);
  } finally { clearTimeout(timer); }
}

export async function once(id: number, claim: () => Promise<unknown>, work: () => Promise<unknown>) {
  if (!Number.isSafeInteger(id)) throw new Error("Missing update_id");
  return scope.run(id, async () => {
    const now = Date.now();
    for (const [key, until] of recent) if (until <= now) recent.delete(key);
    if (recent.has(id)) { console.info("local_duplicate", id); return; }
    if (recent.size >= 4096) recent.delete(recent.keys().next().value as number);
    recent.set(id, now + 600000);
    try {
      const result = await stage("claim", () => redisCall(claim));
      if (result === null) { console.info("redis_duplicate", id); return; }
      if (result !== "OK") throw new Error("Invalid Redis response");
    } catch {
      console.warn("dedup_local_only", id);
    }
    await stage("handler", work);
  });
}

export async function modelsWithinBudget(
  models: string[], run: (model: string, signal: AbortSignal) => Promise<string | null>
): Promise<string | null> {
  let last: unknown = new Error("No Gemini model available");
  const choices = [...new Set(models.map(x => x.trim()).filter(Boolean))].slice(0, 3);
  const lite = choices.indexOf("gemini-3.5-flash-lite");
  if (lite > 0 && choices[0] === "gemini-3.8-flash") {
    choices.unshift(...choices.splice(lite, 1));
  }
  for (const [index, model] of choices.entries()) {
    const signal = AbortSignal.timeout(index === 0 ? 4000 : index === 1 ? 7000 : 3500);
    try {
      const answer = await stage("gemini:" + model, () => run(model, signal));
      if (answer?.trim()) return answer;
      last = new Error("Empty model response");
    } catch (error) {
      last = error;
      const status = (error as {status?: number})?.status;
      console.warn("gemini_failure", {update: scope.getStore(), model, status, timeout: signal.aborted});
      if (status === 401 || status === 400) throw error;
    }
  }
  throw last;
}
