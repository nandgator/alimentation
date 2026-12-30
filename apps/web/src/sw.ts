/// <reference lib="webworker" />
import { clientsClaim } from "workbox-core";
import { ExpirationPlugin } from "workbox-expiration";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { NetworkFirst } from "workbox-strategies";

declare const self: ServiceWorkerGlobalScope;

// The app itself: every file it is made of, kept for offline use.
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Pages open the app shell, which routes itself. The API and sign-in are never answered with it, nor
// the documentation, nor the API reference: a site of its own, put at /reference/ by the proxy in front.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("/index.html"), {
    denylist: [
      /^\/api\//,
      /^\/auth\//,
      /^\/_migrate\//,
      /^\/(docs|guides|doc-assets|reference)(\/|$)/,
    ],
  }),
);

/**
 * The last statement. Reading a workspace goes to the network first; if that fails the copy
 * saved on this device is used and marked, so the page can say so. Only what a person has
 * already looked at is kept, and it is cleared when they sign out (see session.tsx) or their session ends.
 */
export const LAST_SEEN = "last-seen-v1";
const readable = /^\/api\/(me|w\/[^/]+\/(bootstrap|statements|ledger|claims|log))$/;

/** The account an answer to `/api/me` is about: null when signed out, undefined when it is not such an answer. */
async function whose(response: Response): Promise<string | null | undefined> {
  const me = (await response
    .clone()
    .json()
    .catch(() => undefined)) as { account?: { id?: string } | null } | undefined;
  return me?.account === null ? null : me?.account?.id;
}

registerRoute(
  ({ url, request }) => request.method === "GET" && readable.test(url.pathname),
  new NetworkFirst({
    cacheName: LAST_SEEN,
    networkTimeoutSeconds: 6,
    plugins: [
      new ExpirationPlugin({
        maxEntries: 60,
        maxAgeSeconds: 60 * 24 * 3600,
        purgeOnQuotaError: true,
      }),
      {
        // Mark a copy served from the device, and say when it was saved.
        cachedResponseWillBeUsed: async ({ cachedResponse }) => {
          if (!cachedResponse) return cachedResponse;
          const headers = new Headers(cachedResponse.headers);
          headers.set("x-from-device", "1");
          return new Response(cachedResponse.body, { status: cachedResponse.status, headers });
        },
        // What is kept is one person's. A session can end by itself, with nobody pressing Sign out, so the answer to
        // "who is this?" decides: for anyone but the person the copies are of, they all go. "Signed out" is not kept
        // either: served later, while the server is slow or restarting, it would show someone who is signed in the
        // sign-in page, and a sign-in made as the wrong person.
        cacheWillUpdate: async ({ request, response }) => {
          if (response.status !== 200) return null;
          if (new URL(request.url).pathname !== "/api/me") return response;
          const now = await whose(response);
          // Not an answer of ours (a network's own sign-in page, say): it tells nothing about who this is.
          if (now === undefined) return null;
          const cache = await caches.open(LAST_SEEN);
          const kept = await cache.match(request);
          if (now === null || (kept && (await whose(kept))) !== now)
            await Promise.all((await cache.keys()).map((k) => cache.delete(k)));
          return now === null ? null : response;
        },
      },
    ],
  }),
);

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") void self.skipWaiting();
});
clientsClaim();
