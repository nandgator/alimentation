import {
  addMonths,
  type ChoiceData,
  type IsoDate,
  type LogEntryDto,
  type MenuVersion,
  monthEnd,
  monthStart,
  type Special,
} from "@alimentation/core";
import { useCallback, useMemo } from "react";
import { getJson } from "@/api";
import { useWorkspace } from "../context.tsx";
import { type Fetched, useFetch } from "../today/useFetch.ts";

/** What the plate screens read: the kitchen's food and changes, with the entries of the days looked at. */
export interface ChoiceSource {
  /** Null until the menus and the entries have arrived (or the menus have failed and the bootstrap has none). */
  data: ChoiceData | null;
  log: Fetched<LogEntryDto[]>;
  menus: Fetched<MenuVersion[]>;
  /** The menus in hand: all of them, or the one in force when the rest could not be fetched. */
  known: MenuVersion[] | null;
  /** Fetches the day's entries (and the specials beyond the bootstrap) again, keeping what is shown until they arrive. */
  refresh: () => void;
}

/**
 * The data `logChoices`, `plateChoices` and `resolvePlate` need, for the days `from` to `to`: the bootstrap carries the
 * plates, standing changes and specials (kept fresh by every save), the menus and the days' entries are fetched. A
 * special beyond what the bootstrap carries (last month to two months ahead) is fetched for those days, so any day can
 * be looked at. Keep the result as it is between renders: the plate index is cached on it.
 */
export function useChoiceData(from: IsoDate, to: IsoDate, enabled = true): ChoiceSource {
  const ws = useWorkspace();
  const { boot } = ws;
  const menus = useFetch("menus", () => getJson<MenuVersion[]>(`${ws.api}/menus`), enabled);
  const log = useFetch(
    `log:${from}:${to}`,
    () => getJson<LogEntryDto[]>(`${ws.api}/log?from=${from}&to=${to}`),
    enabled,
  );
  const lo = monthStart(addMonths(boot.currentMonth, -1));
  const hi = monthEnd(addMonths(boot.currentMonth, 2));
  const far = from < lo || to > hi;
  const more = useFetch(
    `specials:${from}:${to}`,
    () => getJson<Special[]>(`${ws.api}/specials?from=${from}&to=${to}`),
    enabled && far,
  );
  const known = menus.data ?? (menus.error && boot.menu ? [boot.menu] : null);
  const specials = useMemo(() => {
    if (!far || !more.data) return boot.specials;
    const ids = new Set(more.data.map((s) => s.id));
    return [...boot.specials.filter((s) => !ids.has(s.id)), ...more.data];
  }, [boot.specials, far, more.data]);
  const data = useMemo<ChoiceData | null>(
    () =>
      known && log.data && (!far || more.data || more.error)
        ? {
            catalogue: boot.catalogue,
            menus: known,
            plates: boot.plates,
            specials,
            standing: boot.standing,
            log: log.data,
            services: boot.services,
            enrolments: boot.enrolments,
          }
        : null,
    [
      known,
      log.data,
      far,
      more.data,
      more.error,
      specials,
      boot.catalogue,
      boot.plates,
      boot.standing,
      boot.services,
      boot.enrolments,
    ],
  );
  const { reload: reloadLog } = log;
  const { reload: reloadMore } = more;
  const refresh = useCallback(() => {
    reloadLog();
    if (far) reloadMore();
  }, [reloadLog, reloadMore, far]);
  return { data, log, menus, known, refresh };
}
