import { useSyncExternalStore } from "react";

/** Whether a media query matches, live. Renders false where there is no `matchMedia`. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (on) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const m = window.matchMedia(query);
      m.addEventListener("change", on);
      return () => m.removeEventListener("change", on);
    },
    () =>
      typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : false,
    () => false,
  );
}

/**
 * A phone, where dialogs become sheets and tables become lists: below 768px wide, or a touch screen at most 500px
 * high, which is a phone on its side (844 by 390). A tablet is at least 768px each way, so it is never one.
 */
const NARROW = "(max-width: 767px), (max-height: 500px) and (pointer: coarse)";
export const useIsNarrow = () => useMediaQuery(NARROW);
