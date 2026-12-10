// Turns environment variables (or a .env file) into the settings the service needs. Used by the Node server and the Vercel function.
import fs from "node:fs";
import path from "node:path";
import { Store } from "./lib.mjs";

export function loadEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

/** The signing key from LICENSE_PRIVATE_KEY (paste it as one line, \n for line breaks: works on Vercel) or from a file. */
export function readPrivateKey(env, root) {
  if (env.LICENSE_PRIVATE_KEY) return env.LICENSE_PRIVATE_KEY.replace(/\\n/g, "\n");
  const file = path.resolve(root, env.LICENSE_PRIVATE_KEY_FILE ?? "data/private.pem");
  if (!fs.existsSync(file)) throw new Error(`No signing key. Set LICENSE_PRIVATE_KEY, or run setup (it makes ${file}).`);
  return fs.readFileSync(file, "utf8");
}

/** Store choice: DATABASE_URL (Postgres/Neon) when given, otherwise a JSON file. */
export async function makeStore(env, root) {
  if (env.DATABASE_URL) {
    const { default: pg } = await import("pg");     // only needed (and loaded) when a database is used
    const { PgStore } = await import("./pg-store.mjs");
    const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 });
    pool.on("error", () => { /* an idle connection dropped: the next query opens a new one */ });
    return new PgStore(pool);
  }
  return new Store(path.resolve(root, env.DATA_FILE ?? "data/licenses.json"));
}

export async function configFromEnv(env, root) {
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 24) throw new Error("ADMIN_TOKEN must be at least 24 characters (setup makes one).");
  return {
    store: await makeStore(env, root), privateKeyPem: readPrivateKey(env, root), adminToken: env.ADMIN_TOKEN,
    discordPublicKey: env.DISCORD_PUBLIC_KEY, webhookUrl: env.DISCORD_WEBHOOK_URL, allowedUsers: env.DISCORD_ALLOWED_USERS, allowedRoles: env.DISCORD_ALLOWED_ROLES,
    trustProxy: env.TRUST_PROXY === "1",
  };
}
