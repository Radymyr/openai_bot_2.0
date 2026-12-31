
type BotUser = { id: number; name: string };
const raw = process.env.BOT_PRIVATE_JSON;
if (!raw && process.env.VERCEL_ENV === "production" && process.env.VERCEL_REGION)
  throw new Error("BOT_PRIVATE_JSON is required in production");
export const USERS: BotUser[] = raw ? JSON.parse(raw).users : [];
if (!Array.isArray(USERS) || USERS.some(u => !Number.isSafeInteger(u.id) || typeof u.name !== "string"))
  throw new Error("Invalid private user configuration");
