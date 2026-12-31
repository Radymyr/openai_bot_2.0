import { describe, it, expect } from "vitest";
import { inChat, acquire, release } from "../src/chat-queue.js";
import { once } from "../src/bot-resilience.js";
import { execFileSync } from "node:child_process";

describe("chat queue", () => {
  it("keeps chats separate and waits for previous history writes when offline", async () => {
    const offline = async () => { throw Error("offline"); };
    const events: string[] = [];
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const first = inChat("a", 1, offline, async () => { await gate; events.push("first"); });
    const second = inChat("a", 2, offline, async () => { events.push("second"); });
    await inChat("b", 3, offline, async () => { events.push("other"); });
    expect(events).toEqual(["other"]);
    resume();
    await Promise.all([first,second]);
    expect(events).toEqual(["other","first","second"]);
  });

  it("releases on error and ignores an already processed delivery", async () => {
    let released = 0;
    const execute = async (script: string) => { if (script === release) released++; return 1; };
    await expect(inChat("c", 4, execute, async () => {throw Error("test");})).rejects.toThrow("test");
    let count = 0;
    const run = () => inChat("c", 5, execute, () => once(854501, async () => "OK", async () => ++count));
    await run(); await run();
    expect(count).toBe(1);
    expect(released).toBe(3);
  });

  it("leaves a busy duplicate unclaimed", async () => {
    let ran = false;
    expect(await inChat("d", 6, async () => 2, async () => {ran=true;})).toBe(false);
    expect(ran).toBe(false);
  });

  it.runIf(process.env.GITHUB_ACTIONS === "true" && process.env.RUNNER_OS === "Linux")("orders independent workers in a disposable Redis", () => {
    const name = "bot-queue-" + process.pid;
    const docker = (...args:string[]) => execFileSync("docker",args,{encoding:"utf8",timeout:60000}).trim();
    try {
      docker("run","-d","--name",name,"--network","none","redis:7-alpine");
      const call = (script:string,...args:string[]) => docker("exec",name,"redis-cli","--raw","EVAL",script,"1","chat",...args);
      expect(call(acquire,"10","a","0")).toBe("1");
      expect(call(acquire,"12","c","1")).toBe("0");
      expect(call(acquire,"11","b","2")).toBe("0");
      expect(call(acquire,"10","dup","3")).toBe("2");
      expect(call(release,"wrong")).toBe("0");
      expect(call(release,"a")).toBe("3");
      expect(call(acquire,"12","c","4")).toBe("0");
      expect(call(acquire,"11","b","5")).toBe("1");
      expect(call(release,"b")).toBe("3");
      expect(call(acquire,"12","c","6")).toBe("1");
      expect(call(acquire,"13","d","121000")).toBe("1");
      expect(call(release,"c")).toBe("0");
    } finally { docker("rm","-f",name); }
  }, 100000);
});
