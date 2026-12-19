import { lookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { nodeOpenDb } from "./db/node.ts";
import { selfHost } from "./instance.ts";
import { scheduleHousekeeping } from "./lifecycle/housekeeping.ts";
import { PgDatabasePlacement } from "./placement/pgdatabase.ts";
import { createRuntime } from "./runtime.ts";

/**
 * The Node server: the API, and the built web app from WEB_DIR when it exists (or, with WEB_AT, a way to it).
 * The same application runs on Cloudflare Workers through `worker.ts`.
 */
const env = await selfHost(process.env);
const placement = env.PLACEMENT_ADMIN_URL
  ? new PgDatabasePlacement({ adminUrl: env.PLACEMENT_ADMIN_URL })
  : null;
const { app, deps } = await createRuntime({
  env,
  openDb: nodeOpenDb(),
  placement,
  log: (line) => console.log(JSON.stringify(line)),
  // A client's document is fetched only from a public address, which means knowing what a name points to.
  resolveHost: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
});

const root = new Hono();
root.route("/", app);

const webDir = resolve(env.WEB_DIR ?? "../web/dist");
if (env.WEB_AT) {
  // The page is served somewhere else (by Vite, while developing): a browser that asks this server for a page is sent
  // there, where the page is current and its writes are its own site's, and not shown an old build whose every
  // write would be refused as coming from another site.
  const at = env.WEB_AT;
  root.get("*", (c) => {
    const url = new URL(c.req.url);
    if (/^\/(api|auth|oauth|mcp|\.well-known)(\/|$)/.test(url.pathname)) return c.notFound();
    return c.redirect(new URL(url.pathname + url.search, at).href, 302);
  });
} else if (existsSync(webDir)) {
  const rel = relative(process.cwd(), webDir) || ".";
  // Files under /assets/ are named by their content, so they never change and are kept for a year; everything else
  // (the page, the service worker, the icons) is asked about each time, so a deploy is seen at once.
  const cacheControl = (path: string, c: Context) =>
    void c.header(
      "cache-control",
      /(^|\/)assets\//.test(path) ? "public, max-age=31536000, immutable" : "no-cache",
    );
  root.use("*", serveStatic({ root: rel, onFound: cacheControl }));
  // A file that is not there is not the page: an open tab that asks for a file of a version that is gone must be told
  // so (404), not be handed the page as a script.
  root.get("*", async (c, next) => (c.req.path.startsWith("/assets/") ? c.notFound() : next()));
  root.get("*", serveStatic({ root: rel, path: "index.html", onFound: cacheControl })); // the app routes itself
}

// Finishes wipes, removes old copies and frees stalled moves: on Workers a cron does this.
const stopHousekeeping = scheduleHousekeeping(deps.platform, {
  onReport: (r) => {
    if (
      r.wipesFinished ||
      r.wipedAgain ||
      r.movedCopiesWiped ||
      r.oldCopiesRemoved ||
      r.stalledMovesReleased ||
      r.needAttention.length ||
      r.errors.length
    )
      console.log(JSON.stringify({ t: new Date().toISOString(), msg: "housekeeping", ...r }));
  },
  onError: (e) =>
    console.error(
      JSON.stringify({
        t: new Date().toISOString(),
        msg: "housekeeping failed",
        error: String((e as Error).message).slice(0, 200),
      }),
    ),
});

const port = Number(env.PORT ?? 8787);
const server = serve({ fetch: root.fetch, port }, (info) => {
  console.log(
    JSON.stringify({
      t: new Date().toISOString(),
      msg: "listening",
      port: info.port,
      web: existsSync(webDir),
    }),
  );
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    stopHousekeeping();
    void deps.gate.flush().finally(() => server.close(() => process.exit(0)));
  });
}
