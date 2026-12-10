// Everything the license server knows how to do, with no network code in here so it can be tested without one.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no 0/O/1/I/L, easy to read out loud
export const TOKEN_LIFETIME_HOURS = 72;          // a signed answer is valid this long; the website re-checks much more often

export function newKey() {
  const group = () => Array.from(crypto.randomBytes(4), (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `TSL-${group()}-${group()}-${group()}-${group()}`;
}
export const normalizeKey = (k) => String(k ?? "").trim().toUpperCase();
export const KEY_RE = /^TSL-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
export const maskKey = (k) => k.slice(0, 8) + "-••••-••••-" + k.slice(-4);
export const SAFE_NAME = /^[A-Za-z0-9 _.@#-]{1,60}$/;

export class Conflict extends Error { constructor(m = "conflict") { super(m); this.name = "Conflict"; } }

/**
 * Where licenses are kept. Every store offers the same three async calls, so the rest of the code does not care which one it has:
 *   get(key) -> row | null,  put(row) (throws Conflict if someone else changed or created it meanwhile),  list(limit) -> newest first
 * This one is a plain JSON file (good for a small VPS). pg-store.mjs is the Postgres/Neon one (good for Vercel).
 */
export class Store {
  constructor(file) {
    this.file = file;
    this.data = { licenses: {} };
    if (file && fs.existsSync(file)) this.data = JSON.parse(fs.readFileSync(file, "utf8"));
    this.data.licenses ??= {};
  }
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  async get(key) { const r = this.data.licenses[normalizeKey(key)]; return r ? structuredClone({ version: 0, ...r }) : null; }
  async put(row) {
    const have = this.data.licenses[row.key];
    if (row.version === undefined ? !!have : !have || (have.version ?? 0) !== row.version) throw new Conflict(row.version === undefined ? "exists" : "changed");
    const saved = structuredClone(row); saved.version = (row.version ?? -1) + 1;
    this.data.licenses[row.key] = saved; row.version = saved.version;
    this.save();
  }
  async list(limit = 200) { return Object.values(this.data.licenses).sort((x, y) => y.createdAt.localeCompare(x.createdAt)).slice(0, limit).map((r) => structuredClone(r)); }
}

export async function createLicense(store, { name, days, instances = 1, note = "" }, now = new Date()) {
  if (!SAFE_NAME.test(String(name ?? ""))) throw new Error("name: 1-60 characters, letters, numbers, space and _ . @ # - only");
  const n = Number(instances);
  if (!Number.isInteger(n) || n < 1 || n > 50) throw new Error("instances: a whole number from 1 to 50");
  let expiresAt = null;
  if (days !== undefined && days !== null && days !== "") {
    const d = Number(days);
    if (!Number.isInteger(d) || d < 1 || d > 3650) throw new Error("days: a whole number from 1 to 3650 (leave empty for no expiry)");
    expiresAt = new Date(now.getTime() + d * 86_400_000).toISOString();
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = { key: newKey(), name, note: String(note).slice(0, 200), createdAt: now.toISOString(), expiresAt, maxInstances: n, instances: {}, revoked: false };
    try { await store.put(row); return row; } catch (e) { if (!(e instanceof Conflict)) throw e; }   // key already exists: draw another
  }
  throw new Error("could not find a free key, try again");
}

/** Reads a row, lets fn change it, and saves; retries when somebody else changed it in between. Returns the saved row or null. */
async function change(store, key, fn) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await store.get(key);
    if (!row) return null;
    fn(row);
    try { await store.put(row); return row; } catch (e) { if (!(e instanceof Conflict)) throw e; }
  }
  throw new Error("busy, try again");
}
export const revokeLicense = (store, key, revoked = true) => change(store, key, (r) => { r.revoked = revoked; });
export const resetInstances = (store, key) => change(store, key, (r) => { r.instances = {}; });

const b64 = (buf) => Buffer.from(buf).toString("base64");

/**
 * The check the website calls. Returns {ok:false, reason} or {ok:true, payload, sig}.
 * payload is a JSON TEXT (so the signature is over exact bytes); sig is Ed25519 over it, base64.
 * @param event called with {type:"first_use"|"limit"|"denied", ...} so the caller can post to Discord
 */
export async function verifyLicense(store, privateKey, req, now = new Date(), event = () => {}) {
  const key = normalizeKey(req?.key);
  const instance = String(req?.instance ?? "");
  const nonce = String(req?.nonce ?? "");
  if (!KEY_RE.test(key)) return { ok: false, reason: "unknown_key" };
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(instance) || !/^[A-Za-z0-9_-]{8,64}$/.test(nonce)) return { ok: false, reason: "bad_request" };
  let row, fresh = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    row = await store.get(key);
    if (!row) { event({ type: "denied", reason: "unknown_key", key }); return { ok: false, reason: "unknown_key" }; }
    if (row.revoked) { event({ type: "denied", reason: "revoked", row }); return { ok: false, reason: "revoked" }; }
    if (row.expiresAt && new Date(row.expiresAt) <= now) { event({ type: "denied", reason: "expired", row }); return { ok: false, reason: "expired" }; }
    fresh = false;
    if (!row.instances[instance]) {
      if (Object.keys(row.instances).length >= row.maxInstances) { event({ type: "limit", row }); return { ok: false, reason: "instance_limit" }; }
      row.instances[instance] = { firstSeen: now.toISOString(), host: String(req?.host ?? "").slice(0, 100) };
      fresh = true;
    }
    row.instances[instance].lastSeen = now.toISOString();
    try { await store.put(row); break; } catch (e) { if (!(e instanceof Conflict)) throw e; row = null; }   // two sites at once: look again so the limit still holds
  }
  if (!row) return { ok: false, reason: "busy" };
  if (fresh) event({ type: "first_use", row, instance, host: row.instances[instance].host });
  const payload = JSON.stringify({
    product: "tokenstore", licensee: row.name, instance, nonce,
    expires: row.expiresAt, issuedAt: now.toISOString(),
    validUntil: new Date(now.getTime() + TOKEN_LIFETIME_HOURS * 3_600_000).toISOString(),
  });
  const sig = b64(crypto.sign(null, Buffer.from(payload), privateKey));
  return { ok: true, payload, sig };
}

// ---------------------------------------------------------------- Discord
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
export function discordKeyObject(hex) {
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, Buffer.from(hex, "hex")]), format: "der", type: "spki" });
}
/** Discord signs every request; anything without a valid signature must be refused. */
export function verifyDiscordRequest(publicKeyObj, signatureHex, timestamp, rawBody) {
  try {
    if (!/^[0-9a-f]{128}$/i.test(signatureHex ?? "") || !timestamp) return false;
    return crypto.verify(null, Buffer.concat([Buffer.from(String(timestamp)), rawBody]), publicKeyObj, Buffer.from(signatureHex, "hex"));
  } catch { return false; }
}

const reply = (content) => ({ type: 4, data: { content, flags: 64 } });   // flags 64 = only the person who typed it sees it

/** Handles one slash command. opts: {allowedUsers:Set, allowedRoles:Set, announce(text)} */
export async function handleDiscordCommand(store, interaction, opts, now = new Date()) {
  if (interaction.type === 1) return { type: 1 };
  if (interaction.type !== 2 || interaction.data?.name !== "license") return reply("Unknown command.");
  const userId = interaction.member?.user?.id ?? interaction.user?.id;
  const roles = interaction.member?.roles ?? [];
  const allowed = opts.allowedUsers.has(userId) || roles.some((r) => opts.allowedRoles.has(r));
  if (!allowed) return reply("You are not allowed to manage licenses.");
  const sub = interaction.data.options?.[0];
  const o = Object.fromEntries((sub?.options ?? []).map((x) => [x.name, x.value]));
  const who = `<@${userId}>`;
  try {
    switch (sub?.name) {
      case "create": {
        const row = await createLicense(store, { name: o.name, days: o.days, instances: o.instances ?? 1, note: o.note ?? "" }, now);
        opts.announce?.(`${who} created a license for **${row.name}** (${maskKey(row.key)}, ${row.maxInstances} site(s), ${row.expiresAt ? "expires " + row.expiresAt.slice(0, 10) : "no expiry"})`);
        return reply(`License for **${row.name}**:\n\`${row.key}\`\nSites allowed: ${row.maxInstances}. ${row.expiresAt ? "Expires " + row.expiresAt.slice(0, 10) + "." : "Never expires."}\nSend it to the buyer privately; only you can see this message.`);
      }
      case "revoke": { const r = await revokeLicense(store, o.key); if (!r) return reply("No such key."); opts.announce?.(`${who} revoked the license of **${r.name}** (${maskKey(r.key)})`); return reply(`Revoked ${r.name}. Their site stops working at its next check (within a day).`); }
      case "restore": { const r = await revokeLicense(store, o.key, false); if (!r) return reply("No such key."); opts.announce?.(`${who} restored the license of **${r.name}** (${maskKey(r.key)})`); return reply(`Restored ${r.name}.`); }
      case "reset": { const r = await resetInstances(store, o.key); if (!r) return reply("No such key."); opts.announce?.(`${who} reset the sites of **${r.name}** (${maskKey(r.key)})`); return reply(`${r.name} can now activate on new sites again (limit ${r.maxInstances}).`); }
      case "info": {
        const r = await store.get(o.key); if (!r) return reply("No such key.");
        const inst = Object.entries(r.instances).map(([id, v]) => `• ${v.host || id.slice(0, 8)} (last seen ${String(v.lastSeen ?? "?").slice(0, 16)})`).join("\n") || "none yet";
        return reply(`**${r.name}** ${r.revoked ? "(REVOKED)" : ""}\nCreated ${r.createdAt.slice(0, 10)}; ${r.expiresAt ? "expires " + r.expiresAt.slice(0, 10) : "no expiry"}; sites ${Object.keys(r.instances).length}/${r.maxInstances}\n${inst}${r.note ? "\nNote: " + r.note : ""}`);
      }
      case "list": {
        const rows = await store.list(25);
        return reply(rows.length ? rows.map((r) => `${maskKey(r.key)} — ${r.name}${r.revoked ? " (revoked)" : ""} ${Object.keys(r.instances).length}/${r.maxInstances}`).join("\n") : "No licenses yet.");
      }
      default: return reply("Use /license create, revoke, restore, reset, info or list.");
    }
  } catch (e) { return reply("Could not do that: " + e.message); }
}

/** Posts a line to the Discord webhook (never the full key). Failures are ignored: logging must not break licensing. */
export async function sendWebhook(url, text, fetchImpl = fetch) {
  if (!url) return;
  try { await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "TokenStore licenses", content: text.slice(0, 1900), allowed_mentions: { parse: [] } }) }); } catch { /* ignore */ }
}

export function describeEvent(e) {
  switch (e.type) {
    case "first_use": return `✅ **${e.row.name}** activated on a new site${e.host ? " (" + e.host + ")" : ""} — ${Object.keys(e.row.instances).length}/${e.row.maxInstances}  \`${maskKey(e.row.key)}\``;
    case "limit": return `⚠️ **${e.row.name}** tried a ${e.row.maxInstances + 1}th site (limit ${e.row.maxInstances})  \`${maskKey(e.row.key)}\``;
    case "denied": return e.reason === "unknown_key" ? `❌ Unknown key tried: \`${maskKey(e.key)}\`` : `❌ ${e.reason} license used: **${e.row.name}**  \`${maskKey(e.row.key)}\``;
    default: return null;
  }
}
