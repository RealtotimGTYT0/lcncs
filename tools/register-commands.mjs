// Registers the /license slash command with Discord (run once, again if you change the command).
// Needs DISCORD_APP_ID and DISCORD_BOT_TOKEN in .env. Optionally DISCORD_GUILD_ID (instant, for one server; otherwise global, can take up to an hour).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "../src/server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...loadEnv(path.join(root, ".env")), ...process.env };
if (!env.DISCORD_APP_ID || !env.DISCORD_BOT_TOKEN) { console.error("Put DISCORD_APP_ID and DISCORD_BOT_TOKEN in .env first."); process.exit(1); }
const S = 3, I = 4, STR = (name, description, required = false) => ({ type: 3, name, description, required });
const command = {
  name: "license", description: "Manage TokenStore licenses", default_member_permissions: "0", dm_permission: false,
  options: [
    { type: S, name: "create", description: "Make a new license key", options: [STR("name", "Who it is for", true), { type: I, name: "days", description: "Days until it expires (empty = never)", min_value: 1, max_value: 3650 }, { type: I, name: "instances", description: "How many websites may use it (default 1)", min_value: 1, max_value: 50 }, STR("note", "Private note")] },
    { type: S, name: "revoke", description: "Switch a license off", options: [STR("key", "The license key", true)] },
    { type: S, name: "restore", description: "Switch a revoked license back on", options: [STR("key", "The license key", true)] },
    { type: S, name: "reset", description: "Forget the websites that activated it", options: [STR("key", "The license key", true)] },
    { type: S, name: "info", description: "Show a license", options: [STR("key", "The license key", true)] },
    { type: S, name: "list", description: "Show the latest licenses" },
  ],
};
const base = `https://discord.com/api/v10/applications/${env.DISCORD_APP_ID}` + (env.DISCORD_GUILD_ID ? `/guilds/${env.DISCORD_GUILD_ID}` : "") + "/commands";
const r = await fetch(base, { method: "POST", headers: { authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(command) });
console.log(r.ok ? "Command registered. In Discord: /license create" : `Discord said ${r.status}: ${await r.text()}`);
