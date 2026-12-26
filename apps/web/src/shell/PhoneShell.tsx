import { ArrowLeftIcon, EllipsisIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { hrefOf } from "../pages/workspace/sections.ts";
import { AccountPanel, initials, useAccount } from "./account.tsx";
import { CommandButton } from "./CommandMenu.tsx";
import { KitchenPanel } from "./kitchens.tsx";
import { SkipLink } from "./SkipLink.tsx";
import { StatusBar } from "./StatusBar.tsx";
import { useBackClosesSheet } from "./useBackClosesSheet.ts";
import { useShellNav } from "./useShellNav.ts";

/** A bottom sheet of the shell: a handle, a title, a close button, and Back closes it. */
function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
}) {
  useBackClosesSheet(open, () => onOpenChange(false));
  // Leaving by a link: the page's heading takes focus (RouteEffects), so the sheet must not give it back to its opener.
  const [where] = useLocation();
  const openedAt = useRef(where);
  if (!open) openedAt.current = where;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="shell-sheet gap-2 rounded-t-xl max-md:[&>[data-slot=sheet-close]]:right-[calc(--spacing(3)+env(safe-area-inset-right))]"
        finalFocus={() => openedAt.current === where}
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-muted-foreground/30"
        />
        <SheetHeader className="pt-1 pr-14">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">{description}</SheetDescription>
        </SheetHeader>
        <div className="overflow-y-auto">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

// design: on a short screen (a phone on its side) the label sits beside the icon, so the bar is 48px, not 64px
const tab =
  "relative flex min-h-12 min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:max-w-32 short:min-h-11 short:flex-row short:gap-1.5 [&_svg]:size-5";

/**
 * The shell below 1024px: a top bar, a bar of icons at the bottom, and the rest behind More. On a phone the top bar
 * carries the page's title and the bottom bar the main screens. From 768px (a tablet upright) every screen is in the
 * bottom bar, centred, and the top bar names the kitchen and has the search, as the sidebar's shell does.
 */
export function PhoneShell({ children, onSearch }: { children: ReactNode; onSearch: () => void }) {
  const s = useShellNav();
  const a = useAccount();
  const tablet = useMediaQuery("(min-width: 768px)");
  const [more, setMore] = useState(false);
  const [kitchens, setKitchens] = useState(false);
  const [account, setAccount] = useState(false);
  const { ws, at } = s;
  // Choosing a screen closes whatever sheet was open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it runs when the address changes
  useEffect(() => {
    setMore(false);
    setKitchens(false);
    setAccount(false);
  }, [s.location]);
  const behindMore = tablet ? [] : s.nav.more;
  const moreHere = behindMore.some((m) => s.isActive(m));
  const section = at?.section;
  const sections = tablet ? s.nav.side : s.nav.bar;

  return (
    <div className="phone-shell flex min-h-svh flex-col bg-background">
      <SkipLink />
      {/* design: the bar keeps clear of a notch and the status bar; on a short screen it scrolls away with the page */}
      <header className="sticky top-0 z-30 flex [view-transition-name:top-bar] h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b bg-background pt-[env(safe-area-inset-top)] pr-[max(--spacing(2),env(safe-area-inset-right))] pl-[max(--spacing(2),env(safe-area-inset-left))] short:static">
        {s.detail && section ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Back to ${s.label(section)}`}
            nativeButton={false}
            render={<Link href={hrefOf(ws.base, section)} />}
          >
            <ArrowLeftIcon />
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            aria-label={`${ws.boot.workspace.name}, change kitchen`}
            onClick={() => setKitchens(true)}
          >
            <Avatar size="sm" className="rounded-lg">
              <AvatarFallback className="rounded-lg bg-primary text-primary-foreground">
                {initials(ws.boot.workspace.name)}
              </AvatarFallback>
            </Avatar>
          </Button>
        )}
        {/* From 768px the page's own heading has room to say what it is, so the bar says where: the kitchen, but not
            on Home, whose heading is the kitchen's name already. */}
        <p className="min-w-0 flex-1 truncate text-base font-semibold">
          {tablet
            ? section?.key === "home" && !s.detail
              ? null
              : ws.boot.workspace.name
            : (s.pageTitle ?? ws.boot.workspace.name)}
        </p>
        {tablet ? <CommandButton onClick={onSearch} /> : null}
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          aria-label={`Account, ${a.name}`}
          onClick={() => setAccount(true)}
        >
          <Avatar size="sm">
            <AvatarFallback>{initials(a.name)}</AvatarFallback>
          </Avatar>
        </Button>
      </header>
      <StatusBar />
      <main
        id="main"
        tabIndex={-1}
        // --gutter is the side padding, for a strip that runs to the screen's edges (ScrollStrip): 16px on a phone and
        // 24px from 768px, as in the sidebar's shell, and never under a notch. The page is a container, so a layout
        // splits by the width of its column, not of the screen.
        // design: the page ends above the bottom bar and a page's fixed action, whose heights are tokens (shell.css)
        className="@container min-w-0 flex-1 pt-4 pr-[max(var(--gutter),env(safe-area-inset-right))] pb-[calc(var(--bottom-bar)+var(--page-action,0px)+1rem)] pl-[max(var(--gutter),env(safe-area-inset-left))] outline-none [--gutter:--spacing(4)] [view-transition-name:page] md:pt-6 md:[--gutter:--spacing(6)]"
      >
        {children}
      </main>
      <nav
        aria-label="Sections"
        className="phone-bottom-bar fixed inset-x-0 bottom-0 z-30 flex [view-transition-name:bottom-bar] justify-center border-t bg-background pr-[max(--spacing(1),env(safe-area-inset-right))] pl-[max(--spacing(1),env(safe-area-inset-left))]"
      >
        {sections.map((sec) => {
          const here = s.isActive(sec);
          const badge = s.badge(sec);
          return (
            <Link
              key={sec.key}
              href={s.href(sec)}
              aria-current={here ? "page" : undefined}
              className={cn(
                tab,
                here &&
                  "text-primary before:absolute before:inset-x-3 before:top-0 before:h-0.5 before:bg-highlight",
              )}
            >
              {/* On a short screen the label is beside the icon: the badge, which hangs off the icon, keeps clear of it. */}
              <span className={cn("relative", badge && "short:mr-2.5")}>
                <sec.icon />
                {badge ? (
                  <span className="absolute -top-2 -right-4 min-w-4 rounded-full whitespace-nowrap bg-primary px-1 text-center text-xs leading-4 text-primary-foreground tabular-nums">
                    {badge.text}
                    {badge.sr ? <span className="sr-only"> {badge.sr}</span> : null}
                  </span>
                ) : null}
              </span>
              {s.label(sec)}
            </Link>
          );
        })}
        {behindMore.length > 0 ? (
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={more}
            aria-current={moreHere ? "page" : undefined}
            onClick={() => setMore(true)}
            className={cn(
              tab,
              moreHere &&
                "text-primary before:absolute before:inset-x-3 before:top-0 before:h-0.5 before:bg-highlight",
            )}
          >
            <EllipsisIcon />
            More
          </button>
        ) : null}
      </nav>

      <BottomSheet
        open={more}
        onOpenChange={setMore}
        title="More"
        description="The rest of the screens of this kitchen."
      >
        <nav aria-label="More sections" className="flex flex-col gap-2 px-3 pb-4">
          {behindMore.map((sec) => (
            <Link
              key={sec.key}
              href={s.href(sec)}
              replace
              aria-current={s.isActive(sec) ? "page" : undefined}
              className={cn(
                "flex min-h-12 items-center gap-3 rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                s.isActive(sec)
                  ? "bg-accent text-accent-foreground"
                  : "pointer-fine:hover:bg-muted",
              )}
            >
              <sec.icon className="size-5" />
              {s.label(sec)}
            </Link>
          ))}
        </nav>
      </BottomSheet>
      <BottomSheet
        open={kitchens}
        onOpenChange={setKitchens}
        title="Kitchens"
        description="Go to another kitchen, or to all of yours."
      >
        <KitchenPanel onDone={() => setKitchens(false)} />
      </BottomSheet>
      <BottomSheet
        open={account}
        onOpenChange={setAccount}
        title="Account"
        description="Who you are, how you view this kitchen, the theme, and sign out."
      >
        <AccountPanel onDone={() => setAccount(false)} />
      </BottomSheet>
    </div>
  );
}
