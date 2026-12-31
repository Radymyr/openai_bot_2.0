import { randomUUID } from "node:crypto";
import { redisCall } from "./bot-resilience.js";

type Eval = (script: string, keys: string[], args: string[]) => Promise<unknown>;
type Work = () => Promise<unknown>;

// One short-lived hash per chat. Only update IDs and lease metadata enter Redis.
export const acquire = `
local key, id, token, now = KEYS[1], ARGV[1], ARGV[2], tonumber(ARGV[3])
local owner = redis.call('HGET', key, 'owner')
if owner == token then return 1 end
local active = tonumber(redis.call('HGET', key, 'until') or '0') > now
local head = tonumber(id)
local pending = redis.call('HGETALL', key)
for i = 1, #pending, 2 do
  local n = tonumber(pending[i])
  if n then
    if tonumber(pending[i+1]) <= now then
      redis.call('HDEL', key, pending[i])
    elseif n < head then head = n end
  end
end
if active and redis.call('HGET',key,'current') == id then return 2 end
if active or head < tonumber(id) then
  redis.call('HSET', key, id, now + 10000)
  redis.call('EXPIRE', key, 150)
  return 0
end
redis.call('HDEL', key, id)
redis.call('HSET', key, 'owner', token, 'current', id, 'until', now + 120000)
redis.call('EXPIRE', key, 150)
return 1
`;
export const release = `
if redis.call('HGET', KEYS[1], 'owner') == ARGV[1] then
  return redis.call('HDEL', KEYS[1], 'owner', 'current', 'until')
end
return 0
`;

const tails = new Map<string, Promise<void>>();
async function local(key: string, work: Work) {
  const previous = tails.get(key) ?? Promise.resolve();
  const task = previous.then(async () => { await work(); });
  const tail = task.catch(() => {});
  tails.set(key, tail);
  try { await task; }
  finally { if (tails.get(key) === tail) tails.delete(key); }
}

export async function inChat(key: string, id: number, execute: Eval, work: Work) {
  const token = randomUUID();
  const start = Date.now();
  let waiting = false;
  for (;;) {
    let result: unknown;
    try {
      result = await redisCall(() => execute(acquire, [key], [String(id), token, String(Date.now())]));
      if (result !== 0 && result !== 1 && result !== 2) throw new Error("Invalid queue result");
    } catch {
      if (waiting) return false;
      console.warn("chat_queue_local_only", id);
      await local(key, work);
      return true;
    }
    if (result === 2) return false;
    if (result === 1) break;
    waiting = true;
    if (Date.now() - start >= 20000) return false;
    await new Promise(resolve => setTimeout(resolve, 350));
  }
  try {
    console.info("chat_queue", { update: id, waitMs: Date.now() - start });
    await local(key, work);
    return true;
  } finally {
    try { await redisCall(() => execute(release, [key], [token])); }
    catch { console.warn("chat_release_deferred", id); }
  }
}
