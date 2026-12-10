// The license server as a plain Node program: node src/server.mjs   (settings come from .env, see README.md)
// Not for Vercel: there, api/index.mjs is used instead (same service, different wrapper).
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHandler } from "./app.mjs";
import { Store } from "./lib.mjs";
import { configFromEnv, loadEnvFile } from "./config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export { loadEnvFile as loadEnv };

/** Wraps the handler into a Node http server. cfg.store may be left out: then cfg.dataFile (or memory) is used. */
export function createApp(cfg, fetchImpl = fetch) {
  const store = cfg.store ?? new Store(cfg.dataFile ?? null);
  const handle = createHandler({ ...cfg, store }, fetchImpl);
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 16_384) { res.writeHead(413); return res.end(); } chunks.push(c); }
      const url = new URL(req.url, "http://x");
      const ip = (cfg.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : "") || req.socket.remoteAddress || "?";
      const out = await handle({ method: req.method, path: url.pathname, headers: (n) => req.headers[n.toLowerCase()], body: Buffer.concat(chunks), ip });
      res.writeHead(out.status, out.headers); res.end(out.body);
    } catch (e) { res.writeHead(500); res.end("error"); }
  });
  return { server, store };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = { ...loadEnvFile(path.join(root, ".env")), ...process.env };
  try {
    const cfg = await configFromEnv(env, root);
    const { server } = createApp(cfg);
    const port = Number(env.PORT ?? 8787);
    server.listen(port, () => console.log(`License server on port ${port}. Storage: ${env.DATABASE_URL ? "Postgres (Neon)" : "JSON file"}. Admin page: http://localhost:${port}/  Discord bot: ${env.DISCORD_PUBLIC_KEY ? "on" : "off"}, webhook: ${env.DISCORD_WEBHOOK_URL ? "on" : "off"}`));
  } catch (e) { console.error(e.message); process.exit(1); }
}
