import { useEffect, useRef } from "react";
import { useVault } from "@/state/VaultProvider";
import { SPLASH_FLOOR_MS, shouldHoldSplash } from "./splashHold.ts";

const FADE_MS = 200;

export function SplashGate() {
  const { booting } = useVault();
  const dismissed = useRef(false);

  useEffect(() => {
    const el = document.getElementById("splash");
    if (!el || dismissed.current) return;

    const t0 = window.__LQ_SPLASH_T0 ?? performance.now();
    let hideTimer: ReturnType<typeof setTimeout> | undefined;

    const dismiss = () => {
      if (dismissed.current) return;
      dismissed.current = true;
      el.classList.add("splash--out");
      hideTimer = setTimeout(() => {
        el.setAttribute("hidden", "");
        el.classList.add("splash--done");
      }, FADE_MS);
    };

    // No floor means no timer: once boot finishes the splash fades right away.
    // A future floor would schedule one check at the remaining time, not a
    // polling interval that wakes the main thread every 50ms.
    if (!shouldHoldSplash({ elapsedMs: performance.now() - t0, booting })) {
      dismiss();
    } else if (SPLASH_FLOOR_MS > 0) {
      const remaining = Math.max(0, SPLASH_FLOOR_MS - (performance.now() - t0));
      const floorTimer = setTimeout(() => {
        if (!shouldHoldSplash({ elapsedMs: performance.now() - t0, booting })) dismiss();
      }, remaining);
      return () => {
        clearTimeout(floorTimer);
        if (hideTimer) clearTimeout(hideTimer);
        if (dismissed.current) {
          el.setAttribute("hidden", "");
          el.classList.add("splash--done");
        }
      };
    }

    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      // A later boot update cleans this effect up before the fade timer
      // fires. The dismiss already happened, so hide now instead of leaving
      // the splash up with no second chance.
      if (dismissed.current) {
        el.setAttribute("hidden", "");
        el.classList.add("splash--done");
      }
    };
  }, [booting]);

  return null;
}
