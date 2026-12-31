import "dotenv/config";
import { botCommands } from "./commands.js";

async function setWebhook(): Promise<void> {
  const token = process.env.BOT_TOKEN;
  const webhookUrl = process.env.WEBHOOK_URL;

  if (!token) {
    throw new Error("BOT_TOKEN is missing");
  }

  if (!webhookUrl) {
    throw new Error("WEBHOOK_URL is missing");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${token}/setWebhook`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        allowed_updates: ["message", "business_connection", "business_message"],
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`Webhook setup failed: ${response.status}`);
  }

  const payload = await response.json();
  console.log(payload);

  const commandsResponse = await fetch(
    `https://api.telegram.org/bot${token}/setMyCommands`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commands: botCommands,
      }),
    },
  );

  if (!commandsResponse.ok) {
    throw new Error(`Commands setup failed: ${commandsResponse.status}`);
  }

  const commandsPayload = await commandsResponse.json();
  console.log(commandsPayload);
}

await setWebhook();
