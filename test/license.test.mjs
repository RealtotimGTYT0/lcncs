import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Store, createLicense, verifyLicense, revokeLicense, resetInstances, handleDiscordCommand, verifyDiscordRequest, discordKeyObject, KEY_RE, maskKey } from "../src/lib.mjs";
import { createApp } from "../src/server.mjs";
import { createHandler } from "../src/app.mjs";
import { PgStore } from "../src/pg-store.mjs";

const kp = crypto.generateKeyPairSync("ed25519");
const ask = (key, inst = "instance-aaaa1111", nonce = "nonce-12345678") => ({ key, instance: inst, nonce, host: "shop.test" });
const verifySig = (r) => crypto.verify(null, Buffer.from(r.payload), kp.publicKey, Buffer.from(r.sig, "base64"));

test("keys look right and are unique", async () => {
  const s = new Store(null);
  const keys = new Set();
  for (let i = 0; i < 200; i++) keys.add((await createLicense(s, { name: "A" })).key);
  assert.equal(keys.size, 200);
  for (const k of keys) assert.match(k, KEY_RE);
});

test("a good key gets a signed answer tied to the nonce and the site", async () => {
  const s = new Store(null); const l = await createLicense(s, { name: "Cool Server", days: 30 });
  const r = await verifyLicense(s, kp.privateKey, ask(l.key.toLowerCase()));
  assert.equal(r.ok, true); assert.ok(verifySig(r));
  const p = JSON.parse(r.payload);
  assert.equal(p.nonce, "nonce-12345678"); assert.equal(p.instance, "instance-aaaa1111"); assert.equal(p.licensee, "Cool Server");
  assert.ok(new Date(p.validUntil) > new Date());
  assert.equal(verifySig({ ...r, payload: r.payload.replace("Cool Server", "Other") }), false);
});

test("unknown, revoked, expired", async () => {
  const s = new Store(null); const l = await createLicense(s, { name: "X", days: 1 });
  assert.equal((await verifyLicense(s, kp.privateKey, ask("TSL-AAAA-AAAA-AAAA-AAAA"))).reason, "unknown_key");
  assert.equal((await verifyLicense(s, kp.privateKey, ask("nonsense"))).reason, "unknown_key");
  assert.equal((await verifyLicense(s, kp.privateKey, ask(l.key), new Date(Date.now() + 2 * 86_400_000))).reason, "expired");
  await revokeLicense(s, l.key);
  assert.equal((await verifyLicense(s, kp.privateKey, ask(l.key))).reason, "revoked");
  await revokeLicense(s, l.key, false);
  assert.equal((await verifyLicense(s, kp.privateKey, ask(l.key))).ok, true);
});

test("site limit, same site keeps working, reset frees slots, events fire", async () => {
  const s = new Store(null); const l = await createLicense(s, { name: "X", instances: 2 });
  const ev = []; const v = (i) => verifyLicense(s, kp.privateKey, ask(l.key, i), new Date(), (e) => ev.push(e.type));
  assert.equal((await v("site-one-1111")).ok, true); assert.equal((await v("site-two-2222")).ok, true);
  assert.equal((await v("site-one-1111")).ok, true);
  assert.equal((await v("site-three-333")).reason, "instance_limit");
  assert.deepEqual(ev, ["first_use", "first_use", "limit"]);
  await resetInstances(s, l.key);
  assert.equal((await v("site-three-333")).ok, true);
});

test("bad input to create is refused", async () => {
  const s = new Store(null);
  await assert.rejects(createLicense(s, { name: "bad<>name" }));
  await assert.rejects(createLicense(s, { name: "ok", instances: 0 }));
  await assert.rejects(createLicense(s, { name: "ok", days: -3 }));
  assert.equal(maskKey("TSL-ABCD-EFGH-JKMN-PQRS"), "TSL-ABCD-••••-••••-PQRS");
});

test("discord: only allowed people, signed requests, create/revoke/info", async () => {
  const s = new Store(null);
  const opts = { allowedUsers: new Set(["42"]), allowedRoles: new Set(["role1"]), announce: () => {} };
  const cmd = (uid, sub, options, roles = []) => ({ type: 2, member: { user: { id: uid }, roles }, data: { name: "license", options: [{ name: sub, options }] } });
  assert.match((await handleDiscordCommand(s, cmd("7", "list", []), opts)).data.content, /not allowed/);
  const made = await handleDiscordCommand(s, cmd("42", "create", [{ name: "name", value: "Bob" }, { name: "days", value: 10 }]), opts);
  assert.equal(made.data.flags, 64);
  const key = /TSL-[A-Z0-9-]+/.exec(made.data.content)[0];
  assert.ok(await s.get(key));
  assert.match((await handleDiscordCommand(s, cmd("9", "info", [{ name: "key", value: key }], ["role1"]), opts)).data.content, /Bob/);
  assert.match((await handleDiscordCommand(s, cmd("42", "revoke", [{ name: "key", value: key }]), opts)).data.content, /Revoked/);
  assert.equal((await s.get(key)).revoked, true);
  assert.match((await handleDiscordCommand(s, cmd("42", "list", []), opts)).data.content, /Bob/);
  assert.deepEqual(await handleDiscordCommand(s, { type: 1 }, opts), { type: 1 });
  const d = crypto.generateKeyPairSync("ed25519");
  const hex = d.publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("hex");
  const raw = Buffer.from('{"type":1}'), ts = "1700000000";
  const sig = crypto.sign(null, Buffer.concat([Buffer.from(ts), raw]), d.privateKey).toString("hex");
  assert.equal(verifyDiscordRequest(discordKeyObject(hex), sig, ts, raw), true);
  assert.equal(verifyDiscordRequest(discordKeyObject(hex), sig, ts, Buffer.from('{"type":2}')), false);
  assert.equal(verifyDiscordRequest(discordKeyObject(hex), "zz", ts, raw), false);
});

test("the real HTTP server: verify, admin token, discord signature, webhook", async () => {
  const hooks = [];
  const d = crypto.generateKeyPairSync("ed25519");
  const hex = d.publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("hex");
  const { server } = createApp({ dataFile: null, privateKeyPem: kp.privateKey.export({ type: "pkcs8", format: "pem" }), discordPublicKey: hex, webhookUrl: "http://hook.invalid/x", adminToken: "t".repeat(30), allowedUsers: "42" },
    async (url, init) => { hooks.push(JSON.parse(init.body).content); return { ok: true }; });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, headers = {}) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  try {
    assert.equal((await post("/admin/create", { name: "Z" })).status, 401);
    const c = await (await post("/admin/create", { name: "Zed", instances: 1 }, { authorization: "Bearer " + "t".repeat(30) })).json();
    assert.ok(c.ok && KEY_RE.test(c.license.key));
    const v = await post("/v1/verify", ask(c.license.key)); assert.equal(v.status, 200);
    assert.ok(verifySig(await v.json()));
    assert.equal((await post("/v1/verify", ask(c.license.key, "another-site-9999"))).status, 403);
    assert.equal((await post("/v1/verify", "not json")).status, 400);
    const raw = JSON.stringify({ type: 1 }), ts = "1";
    const sig = crypto.sign(null, Buffer.concat([Buffer.from(ts), Buffer.from(raw)]), d.privateKey).toString("hex");
    assert.equal((await post("/discord", raw, { "x-signature-ed25519": sig, "x-signature-timestamp": ts })).status, 200);
    assert.equal((await post("/discord", raw, { "x-signature-ed25519": "00".repeat(64), "x-signature-timestamp": ts })).status, 401);
    assert.ok(hooks.some((h) => h.includes("Created license for **Zed**")) && hooks.some((h) => h.includes("activated")) && hooks.some((h) => h.includes("tried")), hooks.join(" | "));
    assert.ok(!hooks.some((h) => h.includes(c.license.key)), "full key must never reach the webhook");
  } finally { server.close(); }
});

test("the admin web page is served with a strict content policy and no secrets", async () => {
  const handle = createHandler({ store: new Store(null), privateKeyPem: kp.privateKey.export({ type: "pkcs8", format: "pem" }), adminToken: "t".repeat(30) });
  const call = (method, path, body = "", headers = {}) => handle({ method, path, headers: (n) => headers[n.toLowerCase()], body: Buffer.from(body), ip: "1.1.1.1" });
  const page = await call("GET", "/");
  assert.equal(page.status, 200); assert.match(page.body, /TokenStore licenses/);
  assert.match(page.headers["content-security-policy"], /default-src 'none'/); assert.equal(page.headers["x-frame-options"], "DENY");
  assert.ok(!page.body.includes("t".repeat(30)));
  assert.equal(page.body.includes("innerHTML"), false, "the page must never build HTML from data");
  assert.equal(JSON.parse((await call("GET", "/admin/list", "", { authorization: "Bearer " + "t".repeat(30) })).body).ok, true);
  assert.equal((await call("GET", "/admin/list", "", { authorization: "Bearer nope" })).status, 401);
  assert.equal((await call("GET", "/nothing")).status, 404);
});

const PG = process.env.TEST_DATABASE_URL;
test("Postgres (Neon) store: same behaviour, optimistic locking, two sites at once respect the limit", { skip: PG ? false : "set TEST_DATABASE_URL to run" }, async () => {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: PG });
  await pool.query("DROP TABLE IF EXISTS licenses");
  const s = new PgStore(pool);
  try {
    const l = await createLicense(s, { name: "Pg Test", days: 5, instances: 1 });
    const back = await s.get(l.key.toLowerCase());
    assert.equal(back.name, "Pg Test"); assert.equal(back.version, 0); assert.equal(back.expiresAt.slice(0, 16), l.expiresAt.slice(0, 16));
    const [a, b] = await Promise.all([verifyLicense(s, kp.privateKey, ask(l.key, "site-aaaaaaaa")), verifyLicense(s, kp.privateKey, ask(l.key, "site-bbbbbbbb"))]);
    assert.equal([a, b].filter((r) => r.ok).length, 1, JSON.stringify([a.reason, b.reason]));   // exactly one site wins the single slot
    assert.equal(Object.keys((await s.get(l.key)).instances).length, 1);
    const x = await s.get(l.key), y = await s.get(l.key);
    x.note = "x"; await s.put(x);
    y.note = "y"; await assert.rejects(s.put(y), /changed/);   // stale write refused
    await revokeLicense(s, l.key); assert.equal((await s.get(l.key)).revoked, true);
    assert.equal((await s.list(5)).length, 1);
    await assert.rejects(s.put({ ...l, version: undefined }), /exists/);
  } finally { await pool.end(); }
});
