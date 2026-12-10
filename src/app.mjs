// The whole license service as one function: request in, response out. The Node server (server.mjs) and the Vercel
// function (api/index.mjs) are thin wrappers around it, so both behave identically.
import crypto from "node:crypto";
import { createLicense, revokeLicense, resetInstances, verifyLicense, discordKeyObject, verifyDiscordRequest, handleDiscordCommand, sendWebhook, describeEvent, maskKey } from "./lib.mjs";
import { ADMIN_PAGE } from "./ui.mjs";

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };
const json = (status, obj, extra = {}) => ({ status, headers: { ...JSON_HEADERS, ...extra }, body: JSON.stringify(obj) });
const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
};

/**
 * @param cfg {store, privateKeyPem, adminToken, discordPublicKey?, webhookUrl?, allowedUsers?, allowedRoles?}
 * @returns async (req:{method,path,headers(name),body:Buffer,ip}) => {status,headers,body}
 */
export function createHandler(cfg, fetchImpl = fetch) {
  const store = cfg.store;
  const privateKey = crypto.createPrivateKey(cfg.privateKeyPem);
  const discordKey = cfg.discordPublicKey ? discordKeyObject(cfg.discordPublicKey) : null;
  const csv = (s) => new Set((s ?? "").split(",").map((x) => x.trim()).filter(Boolean));
  const allowedUsers = csv(cfg.allowedUsers), allowedRoles = csv(cfg.allowedRoles);
  const hits = new Map();   // ip -> timestamps. Per running copy only (on serverless each copy has its own), a brake, not a wall.
  const limited = (ip) => { const now = Date.now(); const a = (hits.get(ip) ?? []).filter((t) => now - t < 60_000); a.push(now); hits.set(ip, a); if (hits.size > 5000) hits.clear(); return a.length > 60; };
  const sameToken = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

  return async function handle(req) {
    const pending = [];   // webhook posts: finished before we answer, because serverless hosts freeze the code once the answer is sent
    const announce = (text) => { pending.push(sendWebhook(cfg.webhookUrl, text, fetchImpl)); };
    const finish = async (res) => { await Promise.race([Promise.allSettled(pending), new Promise((r) => setTimeout(r, 2500))]); return res; };
    try {
      const { method, path, ip } = req;
      if (method === "GET" && path === "/health") return json(200, { ok: true });
      if (method === "GET" && (path === "/" || path === "/admin")) return { status: 200, headers: PAGE_HEADERS, body: ADMIN_PAGE };

      if (method === "POST" && path === "/v1/verify") {
        if (limited(ip)) return json(429, { ok: false, reason: "rate_limited" });
        let j; try { j = JSON.parse(req.body.toString("utf8")); } catch { return json(400, { ok: false, reason: "bad_request" }); }
        const r = await verifyLicense(store, privateKey, j, new Date(), (e) => { const t = describeEvent(e); if (t) announce(t); });
        return finish(json(r.ok ? 200 : r.reason === "busy" ? 503 : 403, r));
      }

      if (method === "POST" && path === "/discord") {
        if (!discordKey || !verifyDiscordRequest(discordKey, req.headers("x-signature-ed25519"), req.headers("x-signature-timestamp"), req.body)) return { status: 401, headers: { "content-type": "text/plain" }, body: "bad signature" };
        const out = await handleDiscordCommand(store, JSON.parse(req.body.toString("utf8")), { allowedUsers, allowedRoles, announce });
        return finish(json(200, out));
      }

      if (path.startsWith("/admin/")) {   // used by make-license.bat/.sh and by the admin web page
        if (limited(ip + "-admin")) return json(429, { ok: false });
        const auth = String(req.headers("authorization") ?? "");
        if (!cfg.adminToken || !sameToken(auth, `Bearer ${cfg.adminToken}`)) return json(401, { ok: false, error: "wrong admin token" });
        const j = method === "POST" ? JSON.parse(req.body.toString("utf8") || "{}") : {};
        if (path === "/admin/create") { const row = await createLicense(store, j); announce(`🔑 Created license for **${row.name}** (${maskKey(row.key)}) from the admin page or a script`); return finish(json(200, { ok: true, license: row })); }
        if (path === "/admin/revoke") { const r = await revokeLicense(store, j.key, j.revoked !== false); if (r) announce(`${j.revoked === false ? "♻️ Restored" : "⛔ Revoked"} license of **${r.name}** (${maskKey(r.key)})`); return finish(json(r ? 200 : 404, { ok: !!r })); }
        if (path === "/admin/reset") { const r = await resetInstances(store, j.key); if (r) announce(`🔄 Reset the sites of **${r.name}** (${maskKey(r.key)})`); return finish(json(r ? 200 : 404, { ok: !!r })); }
        if (path === "/admin/list") return json(200, { ok: true, licenses: await store.list(500) });
      }
      return json(404, { ok: false });
    } catch (e) {
      return finish(json(400, { ok: false, error: String(e.message ?? e) }));
    }
  };
}
