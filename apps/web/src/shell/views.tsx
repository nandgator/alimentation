import type { ComponentType } from "react";
import { Bills } from "../pages/workspace/bills/Bills.tsx";
import { Statement } from "../pages/workspace/bills/Statement.tsx";
import { Audit } from "../pages/workspace/books/Audit.tsx";
import { CloseMonths } from "../pages/workspace/books/MonthEnd.tsx";
import { Retention } from "../pages/workspace/books/Retention.tsx";
import { Settlements } from "../pages/workspace/books/Settlements.tsx";
import { YourData } from "../pages/workspace/books/YourData.tsx";
import { History } from "../pages/workspace/history/History.tsx";
import { Home } from "../pages/workspace/home/Home.tsx";
import { LogPage } from "../pages/workspace/meals/LogPage.tsx";
import { Payments } from "../pages/workspace/payments/Payments.tsx";
import { People } from "../pages/workspace/people/People.tsx";
import type { SectionKey } from "../pages/workspace/sections.ts";
import { HolidaysTab } from "../pages/workspace/setup/tabs/Holidays.tsx";
import { ItemsTab } from "../pages/workspace/setup/tabs/Items.tsx";
import { MenuTab } from "../pages/workspace/setup/tabs/Menu.tsx";
import { PricesTab } from "../pages/workspace/setup/tabs/Prices.tsx";
import { RulesTab } from "../pages/workspace/setup/tabs/Rules.tsx";
import { Daily } from "../pages/workspace/today/Daily.tsx";

/**
 * What each address shows: the one place the shell is joined to the screens of the packages that own them.
 * When a package renames or splits its screen it changes its line here by asking WP2; the rest of the shell
 * reads only this table and `sections.ts`.
 */

/** A screen that is one page (the hubs are made of their tabs, below). */
export const VIEW: Record<Exclude<SectionKey, "setup" | "books">, ComponentType> = {
  home: Home,
  today: Daily,
  meals: LogPage,
  payments: Payments,
  history: History,
  people: People,
  bills: Bills,
};

/** A page below a screen: one person, one statement. */
export const DETAIL: Partial<Record<SectionKey, ComponentType>> = {
  people: People,
  bills: Statement,
};

/** The tabs of the two hubs, by their key in `sections.ts`. The hub's title and tabs above them are the shell's. */
export const TAB_VIEW: Record<string, ComponentType> = {
  items: ItemsTab,
  menu: MenuTab,
  prices: PricesTab,
  rules: RulesTab,
  holidays: HolidaysTab,
  "month-end": CloseMonths,
  settlements: Settlements,
  older: Retention,
  audit: Audit,
  data: YourData,
};
