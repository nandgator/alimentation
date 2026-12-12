import { toast } from "@/components/app/toast";

/**
 * Registers the service worker that keeps the app and the last statement available offline.
 *
 * A new version waits. The open page keeps the files it was made from, which the new version would delete, so taking
 * over under it made its next page (one loaded on demand) fail. The person is told, and the new version takes over
 * when they say so, with the page read again; or by itself when every page of the old one is closed.
 */
export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js", { scope: "/" }).then((reg) => {
      const offer = (worker: ServiceWorker) =>
        toast.info("A new version is ready.", {
          duration: Number.POSITIVE_INFINITY,
          action: {
            label: "Reload",
            onClick: () => {
              const reread = () => {
                // design: a new version of the app is made of new files, which only a page read again has
                location.reload();
              };
              navigator.serviceWorker.addEventListener("controllerchange", reread, { once: true });
              worker.postMessage({ type: "SKIP_WAITING" });
            },
          },
        });
      // One that finished installing before this page opened.
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const next = reg.installing;
        next?.addEventListener("statechange", () => {
          if (next.state === "installed" && navigator.serviceWorker.controller) offer(next);
        });
      });
    });
  });
  // A page loaded on demand that is no longer there (a deploy with no worker to hold the old files back): read the
  // page again, once, to get the version that is.
  window.setTimeout(() => {
    try {
      sessionStorage.removeItem("reloaded-for-update");
    } catch {
      // Nothing was kept.
    }
  }, 10_000);
  window.addEventListener("vite:preloadError", (event) => {
    try {
      if (sessionStorage.getItem("reloaded-for-update")) return;
      sessionStorage.setItem("reloaded-for-update", "1");
    } catch {
      return;
    }
    event.preventDefault();
    // design: the page's own files are gone, so only a page read again has the ones that are there
    location.reload();
  });
}

/** What was kept on this device for offline reading is removed when someone signs out. */
export async function forgetThisDevice(): Promise<void> {
  try {
    await caches.delete("last-seen-v1");
  } catch {
    // No cache storage here; nothing was kept.
  }
}

/**
 * A kitchen that has been deleted is removed from what this device kept, and so is the list of kitchens: reading
 * goes to the network first but falls back to the copy here when it is slow, and the copy would bring the kitchen back.
 */
export async function forgetKitchen(slug: string): Promise<void> {
  try {
    const cache = await caches.open("last-seen-v1");
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname;
      if (path === "/api/me" || path.startsWith(`/api/w/${slug}/`)) await cache.delete(request);
    }
  } catch {
    // No cache storage here; nothing was kept.
  }
}
