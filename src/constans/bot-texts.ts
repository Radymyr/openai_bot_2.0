
export type UserText = Record<string, { welcome: string }>;
const raw = process.env.BOT_PRIVATE_JSON;
export const usersTexts: UserText = raw ? JSON.parse(raw).texts : {};
if (!usersTexts || typeof usersTexts !== "object") throw new Error("Invalid welcome configuration");
