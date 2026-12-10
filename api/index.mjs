// Vercel entry point: every address is rewritten to /api (see vercel.json) and handled by the same service as the Node server.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHandler } from "../src/app.mjs";
import { configFromEnv } from "../src/config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let handler; let boot;
async function get() {
  handler ??= await (boot ??= configFromEnv(process.env, root).then((cfg) => createHandler(cfg)));   // built once per running copy
  return handler;
}

async function run(request) {
  const url = new URL(request.url);
  const r = url.searchParams.get("r");                  // vercel.json passes the original path as ?r=
  const route = "/" + (r ?? url.pathname).replace(/^\/+/, "").replace(/^api\/?/, "");
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > 16_384) return new Response("too big", { status: 413 });
  let h; try { h = await get(); } catch (e) { boot = null; return Response.json({ ok: false, error: "License service is not configured: " + e.message }, { status: 500 }); }
  const out = await h({ method: request.method, path: route === "/" ? "/" : route.replace(/\/+$/, ""), headers: (n) => request.headers.get(n) ?? undefined, body, ip: (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "?" });
  return new Response(out.body, { status: out.status, headers: out.headers });
}
export const GET = run;
export const POST = run;
