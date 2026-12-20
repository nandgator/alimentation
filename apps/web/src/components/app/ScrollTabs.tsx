import type { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { TabsList } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

/** How far in from an edge the strip fades, and how far in it keeps the active tab: 2rem. */
const FADE = 32;
/** The active entry of a strip: a tab of `Tabs`, the link of the page that is open, or a pressed toggle. */
const ACTIVE = "[aria-selected=true], [aria-current=page], [aria-pressed=true]";

type Fade = "start" | "end" | "both" | undefined;

/**
 * A row of tabs or links that scrolls sideways inside its column and never widens the page (P-F01). It runs out to
 * the page's edges (`--gutter`, the side padding the shell sets on `main`), fades an edge only where there is more
 * to see (P-F03), and brings the active entry into view when it opens and whenever `active` changes. Outside `main`
 * (a dialog) it runs to its own box; inside a card, set `--gutter` to the card's padding.
 */
export function ScrollStrip({
  active,
  className,
  children,
}: {
  /** What is open; a change brings it into view. */
  active: unknown;
  className?: string;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState<Fade>(undefined);
  const measure = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setFade(start && end ? "both" : start ? "start" : end ? "end" : undefined);
  }, []);
  // Only when it is out of view (or under a fade), and then just enough: centring it pushed the first tab off.
  const reveal = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    const here = el.querySelector<HTMLElement>(ACTIVE);
    if (!here) return measure();
    const box = el.getBoundingClientRect();
    const tab = here.getBoundingClientRect();
    if (tab.left < box.left + FADE) el.scrollLeft -= box.left + FADE - tab.left;
    else if (tab.right > box.right - FADE) el.scrollLeft += tab.right - (box.right - FADE);
    measure();
  }, [measure]);
  // A tab that grows once its count arrives, or a screen that turns, can push the open tab out of view again.
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const sizes = new ResizeObserver(reveal);
    sizes.observe(el);
    if (el.firstElementChild) sizes.observe(el.firstElementChild);
    return () => sizes.disconnect();
  }, [reveal]);
  // Before paint, so the strip opens with the active tab in view rather than jumping to it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is open is what moves the strip
  useLayoutEffect(reveal, [active, reveal]);
  return (
    <div
      ref={strip}
      data-fade={fade}
      onScroll={measure}
      className={cn(
        // design: the strip runs out over the page's side padding, whatever the shell sets it to
        "-mx-[var(--gutter,0px)] scroll-px-8 overflow-x-auto overscroll-x-contain border-b px-[var(--gutter,0px)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "data-[fade=both]:[mask-image:linear-gradient(to_right,transparent,black_2rem,black_calc(100%-2rem),transparent)] data-[fade=end]:[mask-image:linear-gradient(to_left,transparent,black_2rem)] data-[fade=start]:[mask-image:linear-gradient(to_right,transparent,black_2rem)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * The tabs of a page (Payments, Today's meals, a person, the Operator): line tabs in a ScrollStrip. Every tab row
 * uses it, so each one scrolls, fades and brings its open tab into view the same way, with tabs 44px tall under a
 * finger. Put it inside `Tabs`; `value` is the open tab.
 */
export function ScrollTabs({
  value,
  className,
  children,
  ...props
}: Omit<TabsPrimitive.List.Props, "className"> & {
  /** The open tab. */
  value: unknown;
  /** For the strip. */
  className?: string;
}) {
  return (
    <ScrollStrip active={value} className={className}>
      <TabsList variant="line" className="w-max justify-start" {...props}>
        {children}
      </TabsList>
    </ScrollStrip>
  );
}
