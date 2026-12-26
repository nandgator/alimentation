import type { BootstrapDto, Role } from "@alimentation/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation, useParams, useSearch } from "wouter";
import { useRead } from "@/hooks/use-read";
import { api, onKitchenPatch, setActingAs } from "../api.ts";
import { useMedia } from "../home/motion.tsx";
import { KitchenTitle } from "../hooks/use-page-title.ts";
import { ALL_KITCHENS } from "../kitchens.ts";
import { type Workspace, WorkspaceProvider } from "../pages/workspace/context.tsx";
import { homeOf, ROLE_LABEL, switchTarget } from "../pages/workspace/sections.ts";
import { forgetKitchen } from "../pwa.ts";
import { CommandMenu, useCommandMenu } from "./CommandMenu.tsx";
import { DesktopShell } from "./DesktopShell.tsx";
import { PageBoundary } from "./PageBoundary.tsx";
import { PhoneShell } from "./PhoneShell.tsx";
import { ProgressBar } from "./ProgressBar.tsx";
import { RequireSignIn } from "./RequireSignIn.tsx";
import { documentTitle, RouteEffects } from "./RouteEffects.tsx";
import { WorkspaceRoutes } from "./Routes.tsx";
import { ShellSkeleton } from "./ShellSkeleton.tsx";
import { Unavailable } from "./Unavailable.tsx";
import { useShellNav } from "./useShellNav.ts";
import "./shell.css";

const WIDE = "(min-width: 1024px)";
const ROLES: readonly Role[] = ["admin", "supplier", "consumer"];
const roleKey = (slug: string) => `role:${slug}`;
const asRole = (v: string | null | undefined): Role | null => ROLES.find((r) => r === v) ?? null;

/** The role last acted as: `?as=` in the address first, then what this device remembers. */
function startRole(slug: string, search: string): Role | null {
  const fromUrl = asRole(new URLSearchParams(search).get("as"));
  if (fromUrl) return fromUrl;
  try {
    return asRole(localStorage.getItem(roleKey(slug)));
  } catch {
    return null;
  }
}

function Frame() {
  const wide = useMedia(WIDE);
  const s = useShellNav();
  const title = s.pageTitle
    ? documentTitle(
        s.record ? `${s.record} · ${s.at?.section.label}` : s.pageTitle,
        s.ws.boot.workspace.name,
      )
    : documentTitle("Not found", s.ws.boot.workspace.name);
  // The search over the kitchen is the same in both shells: Ctrl/Cmd+K or "/" opens it, and so does each shell's button.
  const menu = useCommandMenu();
  const Shell = wide ? DesktopShell : PhoneShell;
  return (
    <KitchenTitle.Provider value={s.ws.boot.workspace.name}>
      <RouteEffects title={title} />
      <ProgressBar active={s.ws.refreshing} />
      <Shell onSearch={menu.toggle}>
        <PageBoundary home={homeOf(s.ws.base, s.ws.role)}>
          <WorkspaceRoutes />
        </PageBoundary>
      </Shell>
      <CommandMenu open={menu.open} onOpenChange={menu.setOpen} />
    </KitchenTitle.Provider>
  );
}

function Loaded({
  slug,
  boot,
  fromDevice,
  refreshing,
  reload,
  setAs,
}: {
  slug: string;
  boot: BootstrapDto;
  fromDevice: boolean;
  refreshing: boolean;
  reload: () => void;
  setAs: (r: Role) => void;
}) {
  const [location, go] = useLocation();
  const search = useSearch();
  const base = `/w/${slug}`;
  const people = useMemo(() => new Map(boot.people.map((p) => [p.id, p.name])), [boot.people]);
  const switchRole = useCallback(
    (role: Role) => {
      setAs(role);
      try {
        localStorage.setItem(roleKey(slug), role);
      } catch {
        // The choice then lasts only until the page is closed.
      }
      go(
        switchTarget(
          base,
          location,
          search,
          role,
          boot.workspace.moneyEnabled,
          Boolean(boot.rateCard),
        ),
      );
      toast(`Now viewing as ${ROLE_LABEL[role]}`, { duration: 2500 });
    },
    [base, boot.rateCard, boot.workspace.moneyEnabled, go, location, search, setAs, slug],
  );
  const ws: Workspace = {
    slug,
    base,
    boot,
    role: boot.me.role,
    // A page served from the device's copy, with no signal, can be read but not changed: a change would not reach
    // the kitchen, so nothing offers one.
    writable: boot.workspace.state === "ACTIVE" && !fromDevice,
    money: boot.workspace.moneyEnabled,
    fromDevice,
    api: `/api/w/${slug}`,
    refreshing,
    reload,
    switchRole,
    nameOf: (id) => people.get(id) ?? "Someone",
  };
  return (
    <WorkspaceProvider value={ws}>
      <Frame />
    </WorkspaceProvider>
  );
}

function Kitchen({ slug }: { slug: string }) {
  const search = useSearch();
  const [as, setAs] = useState<Role | null>(() => startRole(slug, search));
  useEffect(() => () => setActingAs(null), []);
  // Every read from here on is sent as this role, and kept under it: set before the kitchen is read, so the
  // kitchen's own read is kept under it too. A kitchen opened again is drawn from its last answer at once.
  setActingAs(as);
  const res = useRead(`/api/w/${slug}/bootstrap`, async () => {
    const r = await api.get<BootstrapDto>(`/api/w/${slug}/bootstrap`);
    return { ...r, as };
  });
  const reload = res.reload;

  // A save answers with the kitchen as it now stands (see `onKitchenPatch`): it is laid over what was loaded, and
  // dropped when a fresh load replaces that. A load already on its way may have started before the save landed, so
  // it is followed by one more.
  const [patched, setPatched] = useState<{ base: unknown; boot: BootstrapDto; at: number } | null>(
    null,
  );
  const loaded = useRef(res.data);
  loaded.current = res.data;
  const loading = useRef(res.loading || res.refreshing);
  loading.current = res.loading || res.refreshing;
  useEffect(
    () =>
      onKitchenPatch(
        `/api/w/${slug}/`,
        (patch, at) => {
          const base = loaded.current;
          if (!patch || typeof patch !== "object" || !base) return reload();
          setPatched((prev) => {
            const cur = prev && prev.base === base ? prev : { base, boot: base.data, at: 0 };
            return at < cur.at ? prev : { base, boot: { ...cur.boot, ...patch }, at };
          });
          if (loading.current) reload();
        },
        () => loaded.current?.data.me.role,
      ),
    [slug, reload],
  );
  const boot = patched && patched.base === res.data ? patched.boot : res.data?.data;

  const errorStatus = res.error?.status;
  useEffect(() => {
    if (errorStatus === 410) void forgetKitchen(slug);
  }, [errorStatus, slug]);

  if (res.error && !res.data) {
    const status = res.error.status;
    const fault = status === undefined || status >= 500;
    return (
      <Unavailable
        title={
          status === 403
            ? "You're not in this kitchen"
            : fault
              ? "The kitchen could not be loaded"
              : "Page not found"
        }
        onRetry={fault ? reload : undefined}
        reason={
          status === 404
            ? "There is no kitchen at this address, or you are not in it."
            : status === 410
              ? "This kitchen has been deleted."
              : status === 403
                ? "You are not a member of this kitchen."
                : res.error.message
        }
        showKitchens
        home={ALL_KITCHENS}
        homeLabel="Your kitchens"
      />
    );
  }
  // A changed role waits for its own statement: the old role's must not be shown as the new one's.
  if (!res.data || res.data.as !== as) return <ShellSkeleton />;
  return (
    <Loaded
      slug={slug}
      boot={boot ?? res.data.data}
      fromDevice={res.data.fromDevice}
      refreshing={res.refreshing}
      reload={reload}
      setAs={setAs}
    />
  );
}

/** `/w/:slug/*`: a kitchen, for someone signed in. */
export function WorkspaceShell() {
  const { slug = "" } = useParams();
  return (
    <RequireSignIn>
      <Kitchen key={slug} slug={slug} />
    </RequireSignIn>
  );
}
