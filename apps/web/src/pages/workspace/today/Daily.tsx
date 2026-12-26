import {
  addDays,
  formatQty,
  type IsoDate,
  isValidDate,
  type LogEntryDto,
  type PrepDto,
  type Special,
} from "@alimentation/core";
import {
  BellIcon,
  CheckSquareIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { api, postJson } from "@/api";
import {
  DateField,
  EmptyState,
  PageHeader,
  PageSkeleton,
  ScrollStrip,
  ScrollTabs,
  toast,
} from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useUrlState } from "@/hooks";
import { useRead } from "@/hooks/use-read";
import {
  itemName,
  menuIn,
  serviceName,
  severalServices,
  specialWhat,
  type Words,
} from "../../../catalogue.ts";
import { plural } from "../../../format.ts";
import { INTENT_ACTION, type Intent, intentsFor, type LogBody } from "../../../logForm.ts";
import { editableLines, PLATE_ROUTES, type PlateRule } from "../../../plates.ts";
import { eatingAgainToast, skippingToast } from "../../../words.ts";
import { useWorkspace } from "../context.tsx";
import { BatchDialog, type BatchKind } from "../meals/BatchDialog.tsx";
import { useChoiceData } from "../meals/choiceData.ts";
import { nextWorkingDay } from "../meals/dates.ts";
import { asksFor, leaveScope, plateOf } from "../meals/dayPlate.ts";
import { LogDialog } from "../meals/LogDialog.tsx";
import { LogMenu } from "../meals/LogMenu.tsx";
import { PlateDialog } from "../meals/PlateDialog.tsx";
import { SpecialDialog } from "../meals/SpecialForm.tsx";
import { useAsks } from "../meals/useAsks.ts";
import { AsksSheet } from "./AsksSheet.tsx";
import { longDay, offDay, relativeDay, shortDay } from "./days.ts";
import { LoadError } from "./LoadError.tsx";
import { Prep } from "./Prep.tsx";
import { RequestBar } from "./RequestBar.tsx";
import { RollRowView, type RowMay } from "./RollRowView.tsx";
import {
  buildRoll,
  countWords,
  type DayState,
  headcount,
  type RollRow,
  type RollService,
  rollPrep,
} from "./roll.ts";

/** A change that was refused moves its chip 2px and back, over 150ms, unless the person asks for no motion. */
function shake(el: HTMLElement | undefined) {
  if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  el.animate(
    [{ translate: "0" }, { translate: "-2px" }, { translate: "2px" }, { translate: "0" }],
    { duration: 150 },
  );
}

/**
 * Why a day is closed, in words, with what can be done about it: an admin may change the working days or set the menu;
 * the cook is told the next working day instead of a rule they cannot open.
 */
export function closedWords(
  d: Exclude<DayState, { open: true }>,
  day: string,
  next: string | null,
): { title: string; description: string } {
  const after = next ? ` Next working day: ${next}.` : "";
  return d.why === "weekend"
    ? {
        title: "Not a working day",
        description: `Meals are not served on ${day.split(",")[0]}s.${after}`,
      }
    : d.why === "holiday"
      ? { title: `Holiday: ${d.name}`, description: `No meals are served on this day.${after}` }
      : {
          title: "There is no menu for this day",
          description: "Nothing is served until the menu says what.",
        };
}

/** What to say of a kitchen that is off: "today", or the day. */
const whenWords = (date: IsoDate, today: IsoDate) =>
  date === today ? "today" : `on ${relativeDay(date, today).toLowerCase()}`;

/**
 * Today: who eats which meal on a day (the cook's home, and the admin's day sheet). A day, then a tab for each meal,
 * and in it what is served (the menu's meal, a special), what to cook, and every person with what they have. Each
 * row can change its plate, take an extra, join a special or skip, and a person's ask can be answered from it. "Select"
 * turns the roll into checkboxes and the same changes go to everyone selected. A change takes effect on screen at once
 * where it can, is sent in the background, offers Undo, and rolls back with a message when the server refuses it.
 */
export function Daily() {
  const ws = useWorkspace();
  const { boot } = ws;
  const today = boot.today as IsoDate;
  const [dateParam, setDate] = useUrlState("date", today);
  const date = (isValidDate(dateParam) ? dateParam : today) as IsoDate;
  const [mealParam, setMeal] = useUrlState("meal", "");
  const [query, setQuery] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [dialog, setDialog] = useState<{
    intent: Intent;
    defaults?: { personId?: string; date?: string; serviceIds?: string[] };
  } | null>(null);
  const [plateFor, setPlateFor] = useState<{ personId: string; serviceId: string } | null>(null);
  const [specialFor, setSpecialFor] = useState<string | null>(null);
  const [batch, setBatch] = useState<BatchKind | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [asksOpen, setAsksOpen] = useState(false);

  const src = useChoiceData(date, date);
  const { menus, log, data } = src;
  const known = src.known;
  const menu = known ? menuIn(known, date) : null;
  const prep = useRead<PrepDto>(
    known !== null ? `${ws.api}${PLATE_ROUTES.prep}?date=${date}` : null,
  );
  const afterWrite = useCallback(() => {
    src.refresh();
    prep.reload();
  }, [src.refresh, prep.reload]);
  const asks = useAsks(afterWrite);

  const rule: PlateRule = boot.policy.plateChanges?.who ?? "direct";
  const intents = intentsFor(ws.role, rule);
  const may: RowMay = {
    skip: ws.writable && intents.includes("skip"),
    plate: ws.writable && intents.includes("plate"),
    extra: ws.writable && intents.includes("extra"),
    join: ws.writable && intents.includes("join"),
  };
  const mayOff = ws.writable && intents.includes("off");
  const maySpecial = ws.writable && ws.role !== "consumer";
  // Select only when the bar will have something to do: changing plates alone is nothing on a day whose plates
  // have no dish that can be changed.
  /** A person skipping by a skip of their own, not one for the whole kitchen, which can be taken back. */
  const takesBack = (r: RollRow) =>
    r.state === "leave" &&
    r.leave !== null &&
    !r.leave.allConsumers &&
    r.leave.personId === r.person.id;
  const canSelectWith = (plates: boolean) =>
    may.skip || may.extra || may.join || (may.plate && plates);

  const specials = useMemo(
    () => [...(data?.specials ?? boot.specials)],
    [data?.specials, boot.specials],
  );
  const words: Words = useMemo(
    () => ({ catalogue: boot.catalogue, services: boot.services, specials }),
    [boot.catalogue, boot.services, specials],
  );
  const roll = known && log.data ? buildRoll({ ...boot, specials }, menu, log.data, date) : null;
  // With every meal off, the header's button turns the kitchen back on, so the message does not offer it again.
  const allOff =
    roll?.day.open === true && roll.services.length > 0 && roll.services.every((s) => s.kitchenOff);
  const offWhole = (e: LogEntryDto) =>
    e.action === INTENT_ACTION.off && e.date === date && e.serviceId === null;
  const several = roll ? roll.services.length > 1 || severalServices(boot, date) : false;

  const chips = useRef(new Map<string, HTMLElement>());
  const busy = useRef(new Set<string>());
  const temp = useRef(0);
  const { mutate } = log;

  const fail = (key: string, e: unknown) => {
    shake(chips.current.get(key));
    toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
  };
  const drop = useCallback(
    async (id: string) => {
      await api.del(`${ws.api}/log/${id}`);
      mutate((l) => l.filter((e) => e.id !== id));
      prep.reload();
    },
    [ws.api, mutate, prep.reload],
  );
  const redo = useCallback(
    async (body: LogBody) => {
      await postJson(`${ws.api}/log`, body);
      afterWrite();
    },
    [ws.api, afterWrite],
  );
  const attempt = (f: () => Promise<void>) => () => {
    void f().catch((e) =>
      toast.error(e instanceof Error ? e.message : "That did not work. Try again."),
    );
  };
  const tmpEntry = (body: LogBody, by: string): LogEntryDto => ({
    swapTo: null,
    specialId: null,
    requestId: null,
    ...body,
    id: `tmp-${++temp.current}`,
    loggedBy: boot.me.personId,
    loggedAt: new Date().toISOString(),
    by,
    lateByDays: 0,
  });

  /** Puts one person on leave for one meal, or takes them off it. */
  const setLeave = async (row: RollRow, s: RollService, on: boolean) => {
    const key = `${row.person.id}|${s.service.id}`;
    if (busy.current.has(key) || !data) return;
    busy.current.add(key);
    const name = row.person.name;
    const where = several ? ` for ${serviceName(boot, s.service.id)}` : "";
    try {
      if (on) {
        const body: LogBody = {
          date,
          personId: row.person.id,
          allConsumers: false,
          action: "Leave",
          serviceId: leaveScope(data, row.person, date, s.service.id),
          itemId: null,
          qty: null,
          note: null,
        };
        const tmp = tmpEntry(body, "You");
        mutate((l) => [...l, tmp]);
        try {
          const { id } = await postJson<{ id: string }>(`${ws.api}/log`, body);
          mutate((l) => l.map((e) => (e.id === tmp.id ? { ...e, id } : e)));
          prep.reload();
          toast.undo(
            skippingToast(name, where),
            attempt(() => drop(id)),
          );
        } catch (e) {
          mutate((l) => l.filter((x) => x.id !== tmp.id));
          fail(key, e);
        }
      } else if (row.leave) {
        const old = row.leave;
        mutate((l) => l.filter((e) => e.id !== old.id));
        try {
          await api.del(`${ws.api}/log/${old.id}`);
          prep.reload();
          const whole = old.serviceId === null && several;
          toast.undo(
            whole ? eatingAgainToast(name, " for the whole day") : eatingAgainToast(name, where),
            attempt(() =>
              redo({
                date: old.date,
                personId: old.personId,
                allConsumers: false,
                action: "Leave",
                serviceId: old.serviceId,
                itemId: null,
                qty: null,
                note: old.note,
              }),
            ),
          );
        } catch (e) {
          mutate((l) => [...l, old]);
          fail(key, e);
        }
      }
    } finally {
      busy.current.delete(key);
    }
  };

  /** Signs a person up to an opt-in special, or takes them off it. */
  const setJoin = async (row: RollRow, s: RollService, special: Special, on: boolean) => {
    const key = `${row.person.id}|${s.service.id}|${special.id}`;
    if (busy.current.has(key)) return;
    busy.current.add(key);
    const meal = specialWhat(boot, special);
    const name = row.person.name;
    try {
      if (on) {
        const body: LogBody = {
          date,
          personId: row.person.id,
          allConsumers: false,
          action: "Join",
          serviceId: s.service.id,
          itemId: null,
          specialId: special.id,
          qty: null,
          note: null,
        };
        const tmp = tmpEntry(body, "You");
        mutate((l) => [...l, tmp]);
        try {
          const { id } = await postJson<{ id: string }>(`${ws.api}/log`, body);
          mutate((l) => l.map((e) => (e.id === tmp.id ? { ...e, id } : e)));
          prep.reload();
          toast.undo(
            `${name} is signed up for ${meal}.`,
            attempt(() => drop(id)),
          );
        } catch (e) {
          mutate((l) => l.filter((x) => x.id !== tmp.id));
          fail(key, e);
        }
      } else {
        const old = row.joins.find((e) => e.specialId === special.id);
        if (!old) return;
        mutate((l) => l.filter((e) => e.id !== old.id));
        try {
          await api.del(`${ws.api}/log/${old.id}`);
          prep.reload();
          toast.undo(
            `${name} is off ${meal}.`,
            attempt(() =>
              redo({
                date: old.date,
                personId: old.personId,
                allConsumers: false,
                action: "Join",
                serviceId: old.serviceId,
                itemId: null,
                specialId: old.specialId,
                qty: null,
                note: old.note,
              }),
            ),
          );
        } catch (e) {
          mutate((l) => [...l, old]);
          fail(key, e);
        }
      }
    } finally {
      busy.current.delete(key);
    }
  };

  /** Takes an extra away: every entry behind it, with Undo. */
  const removeExtra = async (row: RollRow, s: RollService, itemId: string) => {
    const x = row.extras.find((e) => e.itemId === itemId);
    if (!x) return;
    const key = `${row.person.id}|${s.service.id}`;
    const ids = new Set(x.entries.map((e) => e.id));
    mutate((l) => l.filter((e) => !ids.has(e.id)));
    try {
      for (const e of x.entries) await api.del(`${ws.api}/log/${e.id}`);
      prep.reload();
      toast.undo(
        `${formatQty(x.qty)} ${itemName(boot, itemId)} taken off for ${row.person.name}.`,
        attempt(async () => {
          for (const e of x.entries)
            await postJson(`${ws.api}/log`, {
              date: e.date,
              personId: e.personId,
              allConsumers: false,
              action: "Extra",
              serviceId: e.serviceId,
              itemId: e.itemId,
              qty: e.qty,
              note: e.note,
            } satisfies LogBody);
          afterWrite();
        }),
      );
    } catch (e) {
      afterWrite();
      fail(key, e);
    }
  };

  /** Takes a kitchen-off day away: the entries behind it, with Undo. `only` limits it to one meal. */
  const turnOn = async (only?: RollService) => {
    const mine = (log.data ?? []).filter(
      (e) =>
        e.action === INTENT_ACTION.off &&
        e.date === date &&
        (only === undefined || e.serviceId === null || e.serviceId === only.service.id),
    );
    if (mine.length === 0) return;
    const ids = new Set(mine.map((e) => e.id));
    mutate((l) => l.filter((e) => !ids.has(e.id)));
    try {
      for (const e of mine) await api.del(`${ws.api}/log/${e.id}`);
      prep.reload();
      toast.undo(
        "The kitchen is back on.",
        attempt(async () => {
          for (const e of mine)
            await postJson(`${ws.api}/log`, {
              date: e.date,
              personId: null,
              allConsumers: true,
              action: INTENT_ACTION.off,
              serviceId: e.serviceId,
              itemId: null,
              qty: null,
              note: e.note,
            } satisfies LogBody);
          afterWrite();
        }),
      );
    } catch (e) {
      afterWrite();
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    }
  };

  /** Takes a special off the day, with Undo (it is served again as it was). */
  const removeSpecial = async (sp: Special) => {
    try {
      await api.del(`${ws.api}${PLATE_ROUTES.special(sp.id)}`);
      afterWrite();
      toast.undo(
        `${specialWhat(boot, sp)} is off the day.`,
        attempt(async () => {
          await postJson(`${ws.api}${PLATE_ROUTES.specials}`, {
            serviceId: sp.serviceId,
            mealId: sp.mealId,
            parts: sp.parts,
            mode: sp.mode,
            ...(sp.amount !== null ? { amount: sp.amount } : {}),
            note: sp.note,
            dates: [sp.date],
          });
          afterWrite();
        }),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    }
  };

  /** Takes back the skip of every selected person who is skipping, with Undo that skips them again. */
  const eatPicked = async (s: RollService) => {
    const rows = s.rows.filter((r) => picked.has(r.person.id) && takesBack(r));
    if (rows.length === 0) return;
    const gone: LogEntryDto[] = [];
    try {
      for (const r of rows) {
        const old = r.leave as LogEntryDto;
        await api.del(`${ws.api}/log/${old.id}`);
        gone.push(old);
      }
      afterWrite();
      toast.undo(
        `${plural(gone.length, "person", "people")} eating again${several ? ` ${serviceName(boot, s.service.id)}` : ""}.`,
        attempt(async () => {
          await api.post(`${ws.api}${PLATE_ROUTES.batch}`, {
            entries: gone.map((e) => ({
              date: e.date,
              personId: e.personId,
              allConsumers: false,
              action: "Leave",
              serviceId: e.serviceId,
              itemId: null,
              qty: null,
              note: e.note,
            })),
          });
          afterWrite();
        }),
      );
      setPicked(new Set());
    } catch (e) {
      // Some may have been taken back before the failure: read the day again so the list says what is so.
      if (gone.length > 0) afterWrite();
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    }
  };

  /** Skips every selected person who is eating, in one batch, with Undo. */
  const skipPicked = async (s: RollService) => {
    if (!data) return;
    const rows = s.rows.filter((r) => picked.has(r.person.id) && r.state === "eating");
    if (rows.length === 0) return;
    try {
      const { data: made } = await api.post<{ ids: string[] }>(`${ws.api}${PLATE_ROUTES.batch}`, {
        entries: rows.map((r) => ({
          date,
          personId: r.person.id,
          allConsumers: false,
          action: "Leave",
          serviceId: leaveScope(data, r.person, date, s.service.id),
          itemId: null,
          qty: null,
          note: null,
        })),
      });
      afterWrite();
      toast.undo(
        `${plural(rows.length, "person", "people")} skipping${several ? ` ${serviceName(boot, s.service.id)}` : ""}.`,
        attempt(async () => {
          for (const id of made.ids) await api.del(`${ws.api}/log/${id}`);
          afterWrite();
        }),
      );
      setPicked(new Set());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    }
  };

  const open = (intent: Intent, defaults?: { personId?: string; serviceIds?: string[] }) =>
    setDialog({ intent, defaults: { date, ...defaults } });

  const endSelect = () => {
    setSelecting(false);
    setPicked(new Set());
  };

  const pending = boot.requests.filter((r) => r.status === "pending");
  const q = query.trim().toLowerCase();
  const prepOf = (s: RollService) => prep.data?.services.find((p) => p.serviceId === s.service.id);

  const panel = (s: RollService) => {
    const plateAt = (r: RollRow) => (data ? plateOf(data, r.person, date, s.service.id) : null);
    const asksOf = (r: RollRow) => asksFor(boot.requests, r.person.id, date);
    const changed = (r: RollRow) => {
      const p = plateAt(r);
      return (
        r.changes.length > 0 ||
        r.joins.length > 0 ||
        r.extras.length > 0 ||
        asksOf(r).length > 0 ||
        (p !== null && (p.special !== null || p.lines.some((l) => l.source !== "menu")))
      );
    };
    const withChange = s.rows.filter(changed).length;
    const rows = s.rows
      .filter((r) => !q || r.person.name.toLowerCase().includes(q))
      .filter((r) => !onlyChanged || changed(r));
    const p = prepOf(s);
    const counted = rollPrep(s, plateAt);
    const prepLine = [
      ["Plates", countWords(counted.plates, words)],
      ["Dishes", countWords(counted.items, words)],
    ].filter(([, t]) => t);
    const people = s.rows.filter((r) => r.state === "eating").length;
    return (
      <div className="flex flex-col gap-4">
        {s.service.mode === "request" && !s.kitchenOff ? (
          <RequestBar service={s} date={date} onChanged={afterWrite} />
        ) : null}
        {s.kitchenOff ? null : (
          // design: one block for the day: what is served, with Add a special at its right; under a line, how many eat
          // and what to cook, with the details beside it
          <Card>
            <CardHeader className="items-center">
              {/* Both rows of the header, as Add a special takes both: so the line sits level with the button. */}
              <div className="row-span-2 flex min-w-0 flex-col gap-1 self-center">
                {s.replace ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <SparklesIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                    <span>
                      Special: <span className="font-medium">{specialWhat(boot, s.replace)}</span>{" "}
                      instead of {itemName(boot, s.mealId)}
                    </span>
                    {s.replace.late ? (
                      <Badge variant="outline">Everyone may skip free</Badge>
                    ) : null}
                    {maySpecial ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="-ml-2"
                        aria-label={`Take ${specialWhat(boot, s.replace)} off the day`}
                        onClick={() => s.replace && void removeSpecial(s.replace)}
                        icon={<XIcon />}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    On the menu:{" "}
                    <span className="font-medium text-foreground">{itemName(boot, s.mealId)}</span>
                  </p>
                )}
                {s.optIns.map((sp) => (
                  <div key={sp.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <SparklesIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                    <span>
                      <span className="font-medium">{specialWhat(boot, sp)}</span> for those who
                      sign up
                      {p?.optIns[sp.id] ? ` · ${p.optIns[sp.id]} joined` : ""}
                    </span>
                    {maySpecial ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="-ml-2"
                        aria-label={`Take ${specialWhat(boot, sp)} off the day`}
                        onClick={() => void removeSpecial(sp)}
                        icon={<XIcon />}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
              {maySpecial ? (
                <CardAction className="self-center">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSpecialFor(s.service.id)}
                    icon={<PlusIcon />}
                  >
                    Add a special
                  </Button>
                </CardAction>
              ) : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-1 border-t pt-(--card-spacing)">
              <p
                // design: the day's count as a label, so it does not compete with the page's title
                className="flex items-center gap-2 font-medium tabular-nums"
                aria-live="polite"
              >
                <UsersIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                {headcount(s)}
              </p>
              {(() => {
                const lead =
                  prepLine.length > 0 ? (
                    <p className="text-sm tabular-nums" data-testid="prep-summary">
                      <span className="sr-only">To cook: </span>
                      {prepLine.map(([label, text], i) => (
                        <span key={label}>
                          {i > 0 ? <span className="text-muted-foreground"> · </span> : null}
                          <span className="text-muted-foreground">{label}: </span>
                          {text}
                        </span>
                      ))}
                    </p>
                  ) : null;
                return p ? <Prep prep={p} words={words} lead={lead} /> : lead;
              })()}
            </CardContent>
          </Card>
        )}
        {s.kitchenOff ? (
          <EmptyState
            title={
              several && !(log.data ?? []).some(offWhole)
                ? `The kitchen is off for ${serviceName(boot, s.service.id)} ${whenWords(date, today)}`
                : `The kitchen is off ${whenWords(date, today)}`
            }
            description="No one is served, so no one is counted. The day's entries stay as they are."
            action={
              mayOff && !allOff ? (
                <Button type="button" variant="outline" onClick={() => void turnOn(s)}>
                  Turn the kitchen back on
                </Button>
              ) : undefined
            }
          />
        ) : s.rows.length === 0 ? (
          <EmptyState
            title={`No one takes this meal ${whenWords(date, today)}`}
            description={
              ws.role === "admin"
                ? "People are added to a meal on their own page."
                : "No one is down for this meal."
            }
            action={
              ws.role === "admin" ? (
                <Button nativeButton={false} render={<Link href={`${ws.base}/people`} />}>
                  Add people
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* design: the search keeps the line's room and the buttons sit beside it, on a phone too */}
            <div className="flex flex-wrap items-center gap-2">
              <InputGroup className="w-auto min-w-0 flex-1 basis-40 @2xl:max-w-xs">
                <InputGroupAddon>
                  <SearchIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label="Search people"
                  placeholder="Search people…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </InputGroup>
              {withChange > 0 ? (
                <Button
                  type="button"
                  variant={onlyChanged ? "secondary" : "outline"}
                  aria-pressed={onlyChanged}
                  onClick={() => setOnlyChanged((v) => !v)}
                >
                  With changes ({withChange})
                </Button>
              ) : null}
              {canSelectWith(
                s.rows.some((r) => {
                  const p = r.state === "eating" ? plateAt(r) : null;
                  return p !== null && editableLines(p).length > 0;
                }),
              ) ? (
                <Button
                  type="button"
                  variant={selecting ? "secondary" : "outline"}
                  aria-pressed={selecting}
                  onClick={() => (selecting ? endSelect() : setSelecting(true))}
                  icon={<CheckSquareIcon />}
                >
                  {selecting ? "Done selecting" : "Select"}
                </Button>
              ) : null}
            </div>
            {s.service.id === current?.service.id ? selectBar : null}
            {rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {onlyChanged && !q ? "No one has a change." : `No one matches “${query}”.`}
              </p>
            ) : (
              // design: one person a row at every width, a line between rows: two to a row read as one row
              <Card className="gap-0 py-0">
                <ul className="[&>li]:border-t [&>li:first-child]:border-t-0">
                  {rows.map((r) => (
                    <RollRowView
                      key={r.person.id}
                      row={r}
                      service={s}
                      plate={plateAt(r)}
                      words={words}
                      today={today}
                      may={may}
                      asks={asksOf(r)}
                      canDecide={ws.role !== "consumer" && ws.writable}
                      select={
                        selecting
                          ? {
                              checked: picked.has(r.person.id),
                              onChange: (on) =>
                                setPicked((cur) => {
                                  const next = new Set(cur);
                                  if (on) next.add(r.person.id);
                                  else next.delete(r.person.id);
                                  return next;
                                }),
                            }
                          : null
                      }
                      register={(el) => {
                        const k = `${r.person.id}|${s.service.id}`;
                        if (el) chips.current.set(k, el);
                        else chips.current.delete(k);
                      }}
                      onLeave={(on) => void setLeave(r, s, on)}
                      onPlate={() =>
                        setPlateFor({ personId: r.person.id, serviceId: s.service.id })
                      }
                      onExtra={() =>
                        open("extra", { personId: r.person.id, serviceIds: [s.service.id] })
                      }
                      onRemoveExtra={(itemId) => void removeExtra(r, s, itemId)}
                      onJoin={(spId, on) => {
                        const sp = s.optIns.find((x) => x.id === spId);
                        if (sp) void setJoin(r, s, sp, on);
                      }}
                      onAccept={(id) => void asks.accept(id)}
                      onDecline={(id) => void asks.decline(id, null)}
                    />
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
        {people === 0 && !s.kitchenOff && s.rows.length > 0 ? (
          <p className="text-sm text-muted-foreground">No one is eating this meal.</p>
        ) : null}
      </div>
    );
  };

  const current = roll?.services.find((s) => s.service.id === mealParam) ?? roll?.services[0];
  const near = [-1, 0, 1].map((n) => addDays(today, n));
  // Tabs only for a day of several meals that is open and served; one meal is its panel alone.
  const meals = roll?.day.open === true && roll.services.length > 1;
  const dayOpen = roll?.day.open === true;
  const serving = dayOpen && roll.services.some((s) => !s.kitchenOff);
  const nextDay = nextWorkingDay(addDays(date, 1), boot.policy.workingDays);
  const action = !dayOpen ? null : allOff && mayOff ? (
    <Button type="button" variant="outline" onClick={() => void turnOn()}>
      Turn the kitchen back on
    </Button>
  ) : serving && intents.length > 0 ? (
    <LogMenu
      intents={intents}
      onPick={(i) => open(i)}
      disabled={!ws.writable}
      label="Log a change"
      variant="outline"
    />
  ) : null;
  const asksButton =
    ws.role !== "consumer" && pending.length > 0 ? (
      <Button type="button" variant="outline" onClick={() => setAsksOpen(true)} icon={<BellIcon />}>
        {pending.length === 1 ? "1 ask" : `${pending.length} asks`}
      </Button>
    ) : null;
  const headerActions =
    action || asksButton ? (
      <div className="flex flex-wrap items-center gap-2">
        {asksButton}
        {action}
      </div>
    ) : undefined;

  const pickedRows = current ? current.rows.filter((r) => picked.has(r.person.id)) : [];
  const eatingPicked = pickedRows.filter((r) => r.state === "eating");
  const skippingPicked = pickedRows.filter(takesBack);
  // Everyone something can be done to: those eating, and those skipping by a skip of their own, which can be taken back.
  const pickable = current
    ? current.rows.filter((r) => r.state === "eating" || (may.skip && takesBack(r)))
    : [];
  // Whether a person's plate has a dish that can be changed: a plate with none is not offered for changing.
  const plateCanChange = (r: RollRow) => {
    const p = data && current ? plateOf(data, r.person, date, current.service.id) : null;
    return p !== null && editableLines(p).length > 0;
  };
  const plateAny = (eatingPicked.length > 0 ? eatingPicked : pickable).some(plateCanChange);
  const selectBar = (
    <>
      {selecting && current ? (
        // What can be done to the people picked: above the list, as every action is, and only what applies.
        <div
          role="toolbar"
          aria-label="Selected people"
          className="flex flex-wrap items-center gap-2"
        >
          <span className="mr-auto text-sm font-medium tabular-nums">
            {plural(eatingPicked.length + skippingPicked.length, "person", "people")} selected
          </span>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              setPicked(
                picked.size >= pickable.length
                  ? new Set()
                  : new Set(pickable.map((r) => r.person.id)),
              )
            }
          >
            {picked.size >= pickable.length && pickable.length > 0 ? "Select none" : "Select all"}
          </Button>
          {may.plate && plateAny ? (
            <Button
              type="button"
              variant="outline"
              disabled={!eatingPicked.some(plateCanChange)}
              onClick={() => setBatch("plate")}
            >
              Change plate
            </Button>
          ) : null}
          {may.skip ? (
            <Button
              type="button"
              variant="outline"
              disabled={eatingPicked.length === 0}
              onClick={() => void skipPicked(current)}
            >
              Skip
            </Button>
          ) : null}
          {may.skip && current.rows.some(takesBack) ? (
            <Button
              type="button"
              variant="outline"
              disabled={skippingPicked.length === 0}
              onClick={() => void eatPicked(current)}
            >
              Eating
            </Button>
          ) : null}
          {may.extra ? (
            <Button
              type="button"
              variant="outline"
              disabled={eatingPicked.length === 0}
              onClick={() => setBatch("extra")}
            >
              Extra
            </Button>
          ) : null}
          {may.join && current.optIns.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              disabled={eatingPicked.length === 0}
              onClick={() => setBatch("join")}
            >
              Join
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );

  return (
    <Tabs
      value={current?.service.id ?? null}
      onValueChange={(v) => {
        setMeal(String(v));
        setPicked(new Set());
      }}
      className="flex flex-col gap-0"
    >
      <PageHeader
        title={date === today ? "Today" : relativeDay(date, today)}
        documentTitle="Today"
        // The date once: under Today, Yesterday or Tomorrow, which do not say it; not under a title that is the date.
        description={near.includes(date) ? longDay(date) : undefined}
        actions={headerActions}
      />

      {/* design: the day and the meal are one line from a 42rem column; on a phone the days scroll in theirs */}
      <div className="mb-4 flex flex-col gap-2 @2xl:flex-row @2xl:items-end @2xl:gap-6">
        <ScrollStrip active={date} className="shrink-0 border-b-0 @2xl:mx-0 @2xl:px-0">
          <div className="flex w-max items-center gap-2 @2xl:pb-1">
            <ToggleGroup
              variant="outline"
              aria-label="Day"
              value={near.includes(date) ? [date] : []}
              onValueChange={(v: string[]) => v[0] && setDate(v[0])}
            >
              {near.map((d) => {
                const off = offDay(d, boot.policy, boot.holidays);
                return (
                  <ToggleGroupItem
                    key={d}
                    value={d}
                    aria-label={off ? `${relativeDay(d, today)}, closed: ${off}` : undefined}
                    title={off ? `Closed: ${off}` : undefined}
                    className={off ? "not-data-pressed:text-muted-foreground" : undefined}
                  >
                    {relativeDay(d, today)}
                    {off ? (
                      // A closed day says so in a word, muted, not struck through and not by an icon alone: the struck
                      // label was hard to read when chosen, and an icon said nothing (P-TODAY-04).
                      <span aria-hidden="true" className="font-normal">
                        · closed
                      </span>
                    ) : null}
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
            <DateField
              value={date}
              onChange={(d) => setDate(d)}
              today={today}
              presets={false}
              label="Choose a day"
              isClosed={(d) => offDay(d as IsoDate, boot.policy, boot.holidays) !== null}
              // design: a calendar button; the title already says the day, so the date is not written a third time
              className="relative w-11 justify-center gap-0 p-0! pointer-fine:w-9"
              textClassName="sr-only"
            />
          </div>
        </ScrollStrip>
        {meals && roll ? (
          <ScrollTabs
            value={current?.service.id}
            aria-label="Meals"
            className="@2xl:mx-0 @2xl:min-w-0 @2xl:flex-1 @2xl:px-0"
          >
            {roll.services.map((s) => (
              <TabsTrigger key={s.service.id} value={s.service.id}>
                {serviceName(boot, s.service.id)}
              </TabsTrigger>
            ))}
          </ScrollTabs>
        ) : null}
      </div>

      {log.error ? (
        <div className="mb-4">
          <LoadError error={log.error} what="the roll" onRetry={log.reload} />
        </div>
      ) : null}
      {menus.error && !menus.data ? (
        <div className="mb-4">
          <LoadError error={menus.error} what="the menu" onRetry={menus.reload} />
        </div>
      ) : null}

      <PageSkeleton loading={!roll && !log.error} variant="list">
        {roll ? (
          !roll.day.open ? (
            <EmptyState
              {...closedWords(roll.day, longDay(date), nextDay === date ? null : shortDay(nextDay))}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  {roll.day.why === "no-menu" && ws.role === "admin" ? (
                    <Button nativeButton={false} render={<Link href={`${ws.base}/setup/menu`} />}>
                      Set the menu
                    </Button>
                  ) : null}
                  {roll.day.why === "weekend" && ws.role === "admin" ? (
                    <Button
                      variant="outline"
                      nativeButton={false}
                      render={<Link href={`${ws.base}/setup/rules`} />}
                    >
                      Change working days
                    </Button>
                  ) : null}
                  {nextDay !== date && roll.day.why !== "no-menu" ? (
                    <Button variant="outline" onClick={() => setDate(nextDay)}>
                      Go to {shortDay(nextDay)}
                    </Button>
                  ) : null}
                </div>
              }
            />
          ) : roll.services.length === 0 ? (
            <EmptyState
              title="The menu serves nothing on this day"
              description={
                ws.role === "admin"
                  ? "Set what the kitchen serves, and on which days, under Menu."
                  : "The menu has no meal for this day."
              }
              action={
                ws.role === "admin" ? (
                  <Button nativeButton={false} render={<Link href={`${ws.base}/setup/menu`} />}>
                    Set the menu
                  </Button>
                ) : undefined
              }
            />
          ) : !meals && current ? (
            panel(current)
          ) : (
            roll.services.map((s) => (
              <TabsContent key={s.service.id} value={s.service.id}>
                {panel(s)}
              </TabsContent>
            ))
          )
        ) : null}
      </PageSkeleton>

      {dialog ? (
        <LogDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          intent={dialog.intent}
          defaults={dialog.defaults}
          onLogged={afterWrite}
        />
      ) : null}
      {plateFor && data ? (
        <PlateDialog
          open
          onOpenChange={(o) => !o && setPlateFor(null)}
          data={data}
          person={
            boot.people
              .filter((x) => x.id === plateFor.personId)
              .map((x) => ({
                id: x.id,
                name: x.name,
                activeFrom: x.activeFrom,
                activeTo: x.activeTo,
              }))[0] ?? null
          }
          date={date}
          serviceId={plateFor.serviceId}
          onChanged={afterWrite}
        />
      ) : null}
      {specialFor && roll ? (
        <SpecialDialog
          open
          onOpenChange={(o) => !o && setSpecialFor(null)}
          date={date}
          serviceId={specialFor}
          usualMeal={itemName(
            boot,
            roll.services.find((s) => s.service.id === specialFor)?.mealId ?? null,
          )}
          people={roll.services.find((s) => s.service.id === specialFor)?.eating ?? 0}
          onSaved={afterWrite}
        />
      ) : null}
      {batch && data && current ? (
        <BatchDialog
          kind={batch}
          open
          onOpenChange={(o) => {
            if (!o) setBatch(null);
          }}
          data={data}
          date={date}
          serviceId={current.service.id}
          people={eatingPicked.map((r) => ({
            id: r.person.id,
            name: r.person.name,
            activeFrom: r.person.activeFrom,
            activeTo: r.person.activeTo,
          }))}
          onDone={() => {
            afterWrite();
            setPicked(new Set());
          }}
        />
      ) : null}
      <AsksSheet open={asksOpen} onOpenChange={setAsksOpen} onDone={afterWrite} />
    </Tabs>
  );
}
