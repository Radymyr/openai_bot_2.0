import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
const runtime = `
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
  for (const model of choices) {
    const signal = AbortSignal.timeout(7000);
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
`;
const helper='src/bot-resilience.ts';
const paths=['api/bot.ts','src/ai/providers/gemini-provider.ts','src/addNewContext.ts','src/services/owner-response-service.ts'];
function edit(s,a,b) {
 const out=s.replace(a,b);
 if(out===s) throw Error("Версия исходников отличается. Не найден участок "+String(a).slice(0,70));
 return out;
}
function patch([bot,g,c,o]){
 if(!bot.includes('business_message')||!g.includes('GEMINI_FALLBACK_MODELS'))throw Error('Нужна локальная версия с Telegram Business и Gemini.');
 bot='import { once } from "../src/bot-resilience.js";\nimport { client as dedupRedis } from "../src/initializers.js";\n'+edit(bot,'await bot.handleUpdate(req.body);',`const id = req.body?.update_id;
    if (!Number.isSafeInteger(id)) return res.status(400).json({ ok: false });
    await once(id,
      () => dedupRedis.set("tg:seen:" + (process.env.BOT_TOKEN || "").split(":")[0] + ":" + id, "1", { nx: true, ex: 86400 }),
      () => bot.handleUpdate(req.body)
    );`);
 g='import { modelsWithinBudget } from "../../bot-resilience.js";\n'+edit(g,/async complete\(messages: ContextMessage\[\]\)[\s\S]*?private async fetchCompletion\(/,`async complete(messages: ContextMessage[]): Promise<string | null> {
    const system = this.extractSystemInstruction(messages);
    const contents = this.toGeminiContents(messages);
    return modelsWithinBudget([GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS],
      (model, signal) => this.fetchCompletion(GEMINI_API_BASE_URL + "/" + model + ":generateContent", system, contents, signal));
  }

  private async fetchCompletion(`);
 g=edit(g,/contents: GeminiContent\[\],?\s*\): Promise<string \| null> \{\s*const response = await fetch\(url, \{/, `contents: GeminiContent[],
    signal: AbortSignal,
  ): Promise<string | null> {
    const response = await fetch(url, {
      signal,`);
 g=g.replace(/function sleep\(ms: number\)[\s\S]*?\n\}/,'').replace(/  private (?:shouldRetrySameModel|shouldFallback|shouldTryNextModel)\([\s\S]*?\n  \}/g,'');
 if(!g.match(/RETRYABLE_STATUSES/g)?.slice(1).length)g=g.replace(/const RETRYABLE_STATUSES = [^;]+;/,'');
 c='import { redisCall, stage } from "./bot-resilience.js";\n'+edit(c,'await client.get<ContextMessage[]>(key)','await stage("redis_read", () => redisCall(() => client.get<ContextMessage[]>(key)))');
 c=edit(c,'await client.set(key, data, { ex: CONTEXT_TTL_SECONDS });','await stage("redis_write", () => redisCall(() => client.set(key, data, { ex: CONTEXT_TTL_SECONDS })));');
 o='import { stage } from "../bot-resilience.js";\n'+edit(o,'await safeSendTyping(ctx);','await stage("typing", async () => safeSendTyping(ctx));');
 o=edit(o,/await safeReply\(ctx, response\.text, \{([\s\S]*?)\}\);/,'await stage("send", async () => safeReply(ctx, response.text, {$1}));');
 return [bot,g,c,o,runtime];
}
async function test(){
 const js=stripTypeScriptTypes(runtime);
 const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
 let n=0;
 const work=async()=>++n;
 await Promise.all(Array.from({length:30},()=>mod.once(10,async()=>'OK',work)));
 assert.equal(n,1);
 await mod.once(11,async()=>null,work);assert.equal(n,1);
 await mod.once(12,async()=>{throw Error()},work);assert.equal(n,2);
 await mod.once(13,()=>new Promise(()=>{}),work);assert.equal(n,3);
 await assert.rejects(mod.once(undefined,async()=>'OK',work));
 let seen=[];
 assert.equal(await mod.modelsWithinBudget(['a','a','b'],async(m,s)=>{
 seen.push(m);if(m==='a')await new Promise((_,reject)=>s.addEventListener('abort',()=>reject(s.reason)));return '739';
 }),'739');assert.deepEqual(seen,['a','b']);
 await assert.rejects(mod.modelsWithinBudget(['a'],async()=>null));
 console.log('OK');
}
if(process.argv.includes('--copy-config')){
 if(process.platform!=='darwin')throw Error('Для macOS');
 const {USERS}=await import(new URL('file://' + encodeURI(process.cwd()) + '/src/users.ts').href);
 const {usersTexts}=await import(new URL('file://' + encodeURI(process.cwd()) + '/src/constans/texts.ts').href);
 assert(Array.isArray(USERS)&&USERS.every(u=>Number.isSafeInteger(u.id)&&typeof u.name==='string')&&usersTexts&&typeof usersTexts==='object','Проверь структуру локальных данных');
 const copy=spawnSync('pbcopy',[],{input:JSON.stringify({users:USERS,texts:usersTexts})});
 assert(copy.status===0,'pbcopy failed');
 console.log('BOT_PRIVATE_JSON скопирован. Вставь только в Vercel.');
}else if(process.argv.includes('--test')){
 const sample=patch([
 'const update="business_message";async function handler(){await bot.handleUpdate(req.body);}',
 'function sleep(ms: number) {\n}\nclass GeminiProvider { async complete(messages: ContextMessage[]){return GEMINI_FALLBACK_MODELS;} private async fetchCompletion(url:string, systemInstruction:string, contents: GeminiContent[], ): Promise<string | null> { const response = await fetch(url, {});return null;}\n  private shouldTryNextModel(){\n  }\n  private toGeminiContents(){}\n}',
 'async function redis(){await client.set(key, data, { ex: CONTEXT_TTL_SECONDS });return await client.get<ContextMessage[]>(key);}',
 'async function reply(){await safeSendTyping(ctx);await safeReply(ctx, response.text, {reply_parameters:{message_id:1}});}'
 ]);
 for(const file of sample)stripTypeScriptTypes(file);
 assert(sample[1].includes('private toGeminiContents')&&sample[1].includes('signal,'));
 assert.throws(()=>patch(['','','','']));
 const keep=setInterval(()=>{},1000);try{await test()}finally{clearInterval(keep)}
}else{
 const {execFileSync}=await import('node:child_process');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const root=process.cwd(),branch='fix/business-webhook',ref='origin/'+branch;
 const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
 const remote=git('remote','get-url','origin');
 if(!/^(?:git@github\.com:|https:\/\/github\.com\/|ssh:\/\/git@github\.com\/)Radymyr\/openai_bot_2\.0(?:\.git)?$/i.test(remote))throw Error('Проверь origin и каталог проекта');
 if(git('rev-parse','--show-toplevel')!==root)throw Error('Нужен корень проекта');
 const read=p=>fs.readFileSync(p,'utf8');
 const adapt=(s)=>s.replace(/(["'](?:\.\.?\/)+(?:src\/)?)users(?:\.js|\.ts)?(["'])/g,'$1bot-users.js$2')
   .replace(/(["'](?:\.\.?\/)+(?:src\/)?constans\/)texts(?:\.js|\.ts)?(["'])/g,'$1bot-texts.js$2');
 const out=patch(paths.map(read)).map(adapt);
 out.forEach(s=>stripTypeScriptTypes(s));
 const base=git('rev-parse',ref);
 if(git('diff','--name-only','ef91327eaadbd4552b5f4d75c2cae1b7d2e138af',ref)!=='scripts/publish-business.mjs')throw Error('Ветка уже изменена, остановка');
 const dir=fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'business-bot-')));
 const allowed=/^(?:(?:api|src|tests)\/[\w./-]+\.ts|(?:package|package-lock|tsconfig|vercel)\.json|vitest\.config\.ts)$/;
 const candidates=git('ls-files','-z','--cached','--others','--exclude-standard').split('\0').filter(p=>allowed.test(p)&&fs.existsSync(p));
 const privateFiles=['src/users.ts','src/constans/texts.ts'];
 for(const p of privateFiles){
   assert(!candidates.includes(p),'Приватный файл попал в список Git: '+p);
   assert(fs.existsSync(p)&&fs.realpathSync(p)===join(root,p),'Нет локального файла '+p);
 }
 const source=new Map();
 for(const p of candidates){
  if(fs.realpathSync(p)!==join(root,p))throw Error('Symlink '+p);
  const s=read(p);
  if(/\d{7,}:[\w-]{28,}|AIza[\w-]{32,}|gsk_[\w-]{24,}|-----BEGIN .*PRIVATE KEY|(?:TOKEN|API_KEY|PASSWORD|SECRET)\s*[:=]\s*["'][^"']{12,}/i.test(s))throw Error('Проверь возможный секрет в '+p);
  source.set(p,p.endsWith(".ts")?adapt(s):s);
 }
 for(const p of [...paths,'src/config/runtime.ts','src/ai/index.ts','package.json','vercel.json'])assert(source.has(p),p);
 assert(/AI_PROVIDER[^=]*=\s*["']gemini/.test(source.get('src/config/runtime.ts')));
 const welcomePath = 'tests/start-content.test.ts';
 const welcomeTest = source.get(welcomePath) ?? git('show',base+':'+welcomePath);
 source.set(welcomePath,"import { vi, afterAll as afterWelcome } from \"vitest\";\nvi.hoisted(() => {\n  vi.stubEnv(\"BOT_PRIVATE_JSON\", JSON.stringify({\n    users: [], texts: { alena: { welcome: \"Привет, Алена!\" } }\n  }));\n});\nafterWelcome(() => { vi.unstubAllEnvs(); });\n" + welcomeTest);
 const adapters={
  'src/bot-users.ts':`
type BotUser = { id: number; name: string };
const raw = process.env.BOT_PRIVATE_JSON;
if (!raw && process.env.VERCEL_ENV === "production" && process.env.VERCEL_REGION)
  throw new Error("BOT_PRIVATE_JSON is required in production");
export const USERS: BotUser[] = raw ? JSON.parse(raw).users : [];
if (!Array.isArray(USERS) || USERS.some(u => !Number.isSafeInteger(u.id) || typeof u.name !== "string"))
  throw new Error("Invalid private user configuration");
`,
  'src/constans/bot-texts.ts':`
export type UserText = Record<string, { welcome: string }>;
const raw = process.env.BOT_PRIVATE_JSON;
export const usersTexts: UserText = raw ? JSON.parse(raw).texts : {};
if (!usersTexts || typeof usersTexts !== "object") throw new Error("Invalid welcome configuration");
`
 };
 for(const [p,s] of Object.entries(adapters)){
   assert(!source.has(p),p+' already exists');
   source.set(p,s);
 }
 git('worktree','add','--detach',dir,base);
 console.log('Временная сборка',dir);
 try{
  process.chdir(dir);
  for(const [p,s] of source){
   fs.mkdirSync(join(p,'..'),{recursive:true});
   if(fs.realpathSync(join(p,'..'))!==join(dir,p,'..')||fs.lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink())throw Error('Symlink '+p);
   fs.writeFileSync(p,s);
  }
  [...paths,helper].forEach((p,i)=>fs.writeFileSync(p,out[i]));
  git('add','--',...source.keys(),helper);
  const run=(cmd,...args)=>execFileSync(cmd,args,{stdio:'inherit'});
  run('npm',fs.existsSync('package-lock.json')?'ci':'install','--no-audit','--no-fund');
  delete process.env.BOT_PRIVATE_JSON;
  run('npm','run','typecheck');
  run('npm','test');
  run(process.execPath,'scripts/publish-business.mjs','--test');

  run('git','diff','--cached','--stat');
  assert(git('diff','--cached','--name-only').split('\n').every(p=>allowed.test(p)));
  git('commit','-m','Sync Telegram Business source, deduplicate webhook deliveries and bound Gemini requests');
  run('git','push','origin','HEAD:refs/heads/'+branch);
  console.log('GitHub OK',git('rev-parse','HEAD'));
  console.log('До выпуска настрой BOT_PRIVATE_JSON в Vercel. Старые файлы остались на Mac.');
 }finally{
  process.chdir(root);
  git('worktree','remove','--force',dir);
 }
}
