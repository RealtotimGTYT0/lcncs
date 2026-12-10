// One-time setup: makes your signing key, a .env file, and writes your public key + server address into the website.
// Usage: node tools/setup.mjs --url https://license.yourdomain.com
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const urlArg = args[args.indexOf("--url") + 1];
const url = args.includes("--url") && urlArg && /^https?:\/\//.test(urlArg) ? urlArg.replace(/\/+$/, "") : null;

fs.mkdirSync(path.join(root, "data"), { recursive: true });
const keyFile = path.join(root, "data", "private.pem");
let priv;
if (fs.existsSync(keyFile)) { priv = crypto.createPrivateKey(fs.readFileSync(keyFile, "utf8")); console.log("Using your existing signing key (data/private.pem)."); }
else {
  const kp = crypto.generateKeyPairSync("ed25519");
  fs.writeFileSync(keyFile, kp.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  priv = kp.privateKey; console.log("Made a new signing key: data/private.pem  (KEEP IT SECRET, back it up, never give it to buyers)");
}
const raw = crypto.createPublicKey(priv).export({ type: "spki", format: "der" }).subarray(-32);
const pub = raw.toString("base64");

const envFile = path.join(root, ".env");
if (!fs.existsSync(envFile)) {
  const tpl = fs.readFileSync(path.join(root, ".env.example"), "utf8").replace("ADMIN_TOKEN=", "ADMIN_TOKEN=" + crypto.randomBytes(24).toString("hex"));
  fs.writeFileSync(envFile, tpl, { mode: 0o600 });
  console.log("Made .env (fill in the Discord lines when you have them).");
}

const cfgFile = path.resolve(root, "..", "web", "src", "services", "license-config.ts");
if (fs.existsSync(cfgFile)) {
  let t = fs.readFileSync(cfgFile, "utf8");
  t = t.replace(/LICENSE_PUBLIC_KEY = "[^"]*"/, `LICENSE_PUBLIC_KEY = "${pub}"`);
  if (url) t = t.replace(/LICENSE_SERVER_URL = "[^"]*"/, `LICENSE_SERVER_URL = "${url}"`);
  fs.writeFileSync(cfgFile, t);
  console.log("Wrote your public key" + (url ? " and server address" : "") + " into web/src/services/license-config.ts");
  if (!url) console.log("  (no --url given: set LICENSE_SERVER_URL in that file by hand, or run setup again with --url https://your-license-server)");
} else console.log("web/src/services/license-config.ts not found here. Put this public key into it by hand:\n" + pub);
const pem = fs.readFileSync(keyFile, "utf8").trim().replace(/\r?\n/g, "\\n");
const adminToken = (/^ADMIN_TOKEN=(.*)$/m.exec(fs.readFileSync(envFile, "utf8")) ?? [])[1] ?? "";
console.log("\nPublic key (safe to share): " + pub);
console.log("\n--- If you host the license site on Vercel (recommended, with a Neon database) ---");
console.log("Add these three in Vercel > your license project > Settings > Environment Variables (they are SECRET, do not post them anywhere):");
console.log("  ADMIN_TOKEN        = " + adminToken);
console.log("  LICENSE_PRIVATE_KEY = " + pem);
console.log("  DATABASE_URL       = (the connection string from Neon, see license-server/README.md)");
console.log("\n--- If you run it on your own machine/VPS instead ---\nstart.sh / start.bat, then make-license to create a key.");
