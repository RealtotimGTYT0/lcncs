// Licenses in a Postgres database (Neon recommended). Needs the "pg" package: npm install.
import { Conflict } from "./lib.mjs";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS licenses (
  key           text PRIMARY KEY,
  name          text NOT NULL,
  note          text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL,
  expires_at    timestamptz,
  max_instances integer NOT NULL,
  revoked       boolean NOT NULL DEFAULT false,
  instances     jsonb NOT NULL DEFAULT '{}'::jsonb,
  version       integer NOT NULL DEFAULT 0
)`;

const toRow = (r) => ({
  key: r.key, name: r.name, note: r.note, createdAt: new Date(r.created_at).toISOString(),
  expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
  maxInstances: r.max_instances, revoked: r.revoked, instances: r.instances ?? {}, version: r.version,
});

export class PgStore {
  /** @param db anything with query(text, params) -> {rows, rowCount}: a pg Pool, or a Neon pool */
  constructor(db) { this.db = db; this.ready = null; }
  async init() { this.ready ??= this.db.query(SCHEMA).catch((e) => { this.ready = null; throw e; }); await this.ready; }

  async get(key) {
    await this.init();
    const r = await this.db.query("SELECT * FROM licenses WHERE key = $1", [String(key).trim().toUpperCase()]);
    return r.rows[0] ? toRow(r.rows[0]) : null;
  }
  async put(row) {
    await this.init();
    if (row.version === undefined) {
      const r = await this.db.query(
        "INSERT INTO licenses (key, name, note, created_at, expires_at, max_instances, revoked, instances, version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,0) ON CONFLICT (key) DO NOTHING",
        [row.key, row.name, row.note, row.createdAt, row.expiresAt, row.maxInstances, row.revoked, JSON.stringify(row.instances)]);
      if (r.rowCount === 0) throw new Conflict("exists");
      row.version = 0;
      return;
    }
    // optimistic lock: only save if nobody changed the row since we read it
    const r = await this.db.query(
      "UPDATE licenses SET name=$2, note=$3, expires_at=$4, max_instances=$5, revoked=$6, instances=$7::jsonb, version=version+1 WHERE key=$1 AND version=$8",
      [row.key, row.name, row.note, row.expiresAt, row.maxInstances, row.revoked, JSON.stringify(row.instances), row.version]);
    if (r.rowCount === 0) throw new Conflict("changed");
    row.version += 1;
  }
  async list(limit = 200) {
    await this.init();
    const r = await this.db.query("SELECT * FROM licenses ORDER BY created_at DESC LIMIT $1", [Math.min(Math.max(limit | 0, 1), 1000)]);
    return r.rows.map(toRow);
  }
}
