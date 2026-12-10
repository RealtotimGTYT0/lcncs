// Used by make-license.bat (Windows has no good JSON tools in .bat files). Same job as make-license.sh.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "../src/server.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...loadEnv(path.join(root, ".env")), ...process.env };
const [name, days, sites] = process.argv.slice(2);
if (!env.ADMIN_TOKEN) { console.error("No ADMIN_TOKEN in .env. Run setup.bat first."); process.exit(1); }
const url = (env.LICENSE_URL ?? `http://127.0.0.1:${env.PORT ?? 8787}`).replace(/\/+$/, "");
const body = { name, instances: Number(sites ?? 1) };
if (days) body.days = Number(days);
try {
  const r = await fetch(url + "/admin/create", { method: "POST", headers: { authorization: `Bearer ${env.ADMIN_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!j.ok) { console.error("The server said:", j.error ?? JSON.stringify(j)); process.exit(1); }
  console.log(`\nLicense for ${name}:\n  ${j.license.key}\n(sites: ${j.license.maxInstances}, ${j.license.expiresAt ? "expires " + j.license.expiresAt.slice(0, 10) : "never expires"})`);
} catch { console.error(`Could not reach the license server at ${url} (is it running? start.bat)`); process.exit(1); }
