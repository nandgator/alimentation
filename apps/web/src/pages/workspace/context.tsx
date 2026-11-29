import type { BootstrapDto, Role } from "@alimentation/core";
import { createContext, type ReactNode, useContext, useEffect } from "react";
import { LocaleContext, setFormatLocale } from "../../format.ts";

export interface Workspace {
  slug: string;
  boot: BootstrapDto;
  /** The role being acted as. */
  role: Role;
  /** False while the workspace is being moved or has moved. */
  writable: boolean;
  /** Whether the kitchen tracks money. When it does not, there are no prices, bills or payments to show. */
  money: boolean;
  fromDevice: boolean;
  /** The kitchen's own address, `/w/{slug}`: what every link inside it starts with. */
  base: string;
  api: string;
  /** Whether the statement is being fetched again while the old one stays on screen. */
  refreshing: boolean;
  /** Fetches the statement again, keeping what is shown until the new one arrives. */
  reload(): void;
  /** Acts as another of the person's roles: no page load, and the new role's home opens. */
  switchRole(role: Role): void;
  nameOf(personId: string): string;
}

const Ctx = createContext<Workspace | null>(null);

/**
 * Provides the workspace, and with it the kitchen's region: the formatters in `format.ts` write money and dates in
 * it. It is set while this renders, so everything below reads the kitchen's region on its first paint, and put
 * back to the browser's when the kitchen is left.
 */
export function WorkspaceProvider({ value, children }: { value: Workspace; children: ReactNode }) {
  const locale = value.boot.workspace.locale;
  setFormatLocale(locale);
  useEffect(() => {
    setFormatLocale(locale);
    return () => setFormatLocale(null);
  }, [locale]);
  return (
    <Ctx.Provider value={value}>
      <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
    </Ctx.Provider>
  );
}
export function useWorkspace(): Workspace {
  const w = useContext(Ctx);
  if (!w) throw new Error("outside a workspace");
  return w;
}
