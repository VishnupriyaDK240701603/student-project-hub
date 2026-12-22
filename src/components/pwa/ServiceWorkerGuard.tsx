"use client";

import { useEffect } from "react";

/** Remove a previously installed production worker when running local development. */
export function ServiceWorkerGuard() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV === "production") {
      // Keep the worker updated from every app route, not only the design page.
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      return;
    }

    void navigator.serviceWorker.getRegistrations().then(async (registrations) => {
      await Promise.all(
        registrations
          .filter((registration) =>
            [registration.active, registration.waiting, registration.installing].some((worker) => {
              if (!worker) return false;
              const script = new URL(worker.scriptURL);
              return script.origin === window.location.origin && script.pathname === "/sw.js";
            }),
          )
          .map((registration) => registration.unregister()),
      );

      const cacheNames = await caches.keys();
      await Promise.all(
        cacheNames
          .filter((name) => name.startsWith("sph-static-"))
          .map((name) => caches.delete(name)),
      );
    });
  }, []);

  return null;
}
