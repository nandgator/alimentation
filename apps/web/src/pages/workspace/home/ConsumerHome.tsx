import {
  addDays,
  addMonths,
  type HistoryEventDto,
  type IsoDate,
  isMoneyStatement,
  type LedgerDto,
  type LogEntryDto,
  type MealStatementDto,
  type Month,
  monthEnd,
  monthOf,
  monthStart,
  plateChoices,
  type StatementDto,
  specialItem,
  type Weekday,
} from "@alimentation/core";
import { ChevronDownIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "wouter";
import {
  Money,
  PageHeader,
  PageSkeleton,
  PlateSummary,
  StatusBadge,
  toast,
} from "@/components/app";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useIsNarrow, useMediaQuery } from "@/hooks/use-media-query";
import { useRead } from "@/hooks/use-read";
import { cn } from "@/lib/utils";
import { api, postJson } from "../../../api.ts";
import { everSeveral, itemName, serviceName, specialWhat } from "../../../catalogue.ts";
import { ago, dayMonth, monthLong, plural, weekday } from "../../../format.ts";
import { MonthBoard } from "../../../home/Board.tsx";
import { weeks } from "../../../home/month.ts";
import { type PlateRule, requestWords } from "../../../plates.ts";
import { extrasWords, sentence } from "../../../words.ts";
import { dueOf, statusFor, weekdayDay } from "../bills/figures.ts";
import { CardHeading } from "../bills/StatCard.tsx";
import { StatementBody } from "../bills/StatementCard.tsx";
import { useWorkspace } from "../context.tsx";
import { kindOf, pieces } from "../history/feed.ts";
import { type ChoiceSource, useChoiceData } from "../meals/choiceData.ts";
import { nextWorkingDay } from "../meals/dates.ts";
import { asksFor, leaveScope, plateOf } from "../meals/dayPlate.ts";
import { PlateDialog } from "../meals/PlateDialog.tsx";
import { SkipRangeDialog } from "../meals/SkipRangeDialog.tsx";
import { useAsks } from "../meals/useAsks.ts";
import { coveredByClaims, leftToPay } from "../payments/claims.ts";
import { PayDialog } from "../payments/PayDialog.tsx";
import { cookName, PAY } from "../payments/payWords.ts";
import { relativeDay, shortDay } from "../today/days.ts";
import {
  daySteps,
  nextStep,
  ownEntries,
  stepBodies,
  stepNow,
  stepTile,
  stepWords,
} from "./dayCycle.ts";
import { MenuCard } from "./MenuCard.tsx";
import {
  boardTiles,
  fortnight,
  mondayOf,
  ownSlots,
  servedMeal,
  type TileView,
} from "./mealMonth.ts";
import { requestDays } from "./requests.ts";
import { SharesTotals } from "./SharesTotals.tsx";
import { type DaySlot, nextDays, upcomingSpecials } from "./today.ts";

/** The hero: what the person owes, in one sentence, with the one thing to do about it. */
function Hero({ statement: s }: { statement: StatementDto | undefined }) {
  const ws = useWorkspace();
  const { boot } = ws;
  const month = monthLong(boot.currentMonth);
  const [paying, setPaying] = useState(false);
  if (!s)
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <CardHeading>Your bill</CardHeading>
          </CardTitle>
          <CardDescription>
            Your bill will show here once the kitchen has a menu and prices.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  // What the person says they paid, this month and earlier, that the cook has not confirmed yet: not owed while it
  // waits, so it is taken off what they owe and said beside it.
  const claimed = s.claimedPending + s.earlierClaimed;
  const cook = cookName(boot);
  const owing = { due: dueOf(s), claimed };
  const due = leftToPay(owing);
  const covered = coveredByClaims(owing);
  const earlier = Math.max(0, s.earlierUnpaid - s.earlierClaimed);
  const direct = boot.policy.payments === "direct";
  const canPay = ws.writable && !direct;
  const st = covered ? null : statusFor(s, boot.currentMonth, cookName(boot));
  // On a wide screen the card is one row: what is still to pay with its button, then what waits for the cook as a
  // figure of its own at the end. On a phone the same things stack, the wait said in a sentence.
  const waiting = claimed > 0 && !covered;
  return (
    <Card aria-labelledby="hero-title" className="@2xl:flex-row @2xl:items-center">
      {/* What is still to pay, with the one thing to do about it beside it. */}
      <div className="flex min-w-0 flex-1 flex-col gap-(--card-spacing) @2xl:flex-row @2xl:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-(--card-spacing)">
          <CardHeader>
            <CardDescription className="flex flex-wrap items-center gap-2">
              {month}
              {st ? <StatusBadge status={st.status} label={st.label} /> : null}
              {s.basis === "Projected" && st?.status !== "projected" ? (
                <StatusBadge status="projected" />
              ) : null}
            </CardDescription>
            <CardTitle>
              <h2 id="hero-title" className="text-2xl font-[650] tracking-tight">
                {covered ? (
                  <>
                    You said you paid <Money paise={claimed} />
                  </>
                ) : due > 0 ? (
                  <>
                    {PAY.stillToPay} <Money paise={due} />
                  </>
                ) : due < 0 ? (
                  <>
                    {PAY.paidAhead} <Money paise={-due} />
                  </>
                ) : s.billed > 0 ? (
                  "You're all paid up"
                ) : (
                  "Nothing to pay yet"
                )}
              </h2>
            </CardTitle>
          </CardHeader>
          {/* On a wide screen the badge says Projected and the wait has its own figure, so the line stays only when
            it says more: what is from earlier months, or what waits for the cook when that is all of it. */}
          <CardContent
            className={cn(
              "flex flex-col gap-3",
              (earlier > 0 && due > 0) || covered ? "" : "@2xl:hidden",
            )}
          >
            <p className="text-sm text-muted-foreground">
              {earlier > 0 && due > 0 ? (
                <>
                  Includes <Money paise={Math.min(earlier, due)} /> from earlier months.{" "}
                </>
              ) : null}
              {covered ? `${PAY.waitingFor(cook)} to confirm it. ` : null}
              {waiting ? (
                <span className="@2xl:hidden">
                  You also said you paid <Money paise={claimed} />, waiting for {cook} to confirm
                  it.{" "}
                </span>
              ) : null}
              {s.basis === "Projected" ? (
                <span className="@2xl:hidden">Projected to month end. </span>
              ) : null}
            </p>
          </CardContent>
        </div>
        <CardContent className="flex flex-col @2xl:shrink-0">
          {covered ? null : canPay ? (
            <Button
              type="button"
              size="lg"
              variant={due > 0 ? "default" : "outline"}
              className="w-full sm:w-auto sm:self-start @2xl:self-auto"
              onClick={() => setPaying(true)}
            >
              I paid
            </Button>
          ) : (
            <Button
              size="lg"
              variant={due > 0 ? "default" : "outline"}
              className="w-full sm:w-auto sm:self-start @2xl:self-auto"
              render={<Link href={`${ws.base}/payments`} />}
              nativeButton={false}
            >
              Pay
            </Button>
          )}
          {canPay ? <PayDialog open={paying} onOpenChange={setPaying} /> : null}
        </CardContent>
      </div>
      {/* What waits for the cook: said, not to do again, so it has no button of its own. */}
      {waiting ? (
        <div className="hidden min-w-0 flex-col gap-1 border-l px-(--card-spacing) @2xl:flex">
          <span className="text-sm text-muted-foreground">{PAY.waitingFor(cook)}</span>
          <span className="text-xl font-[650] tracking-tight tabular-nums">
            <Money paise={claimed} />
          </span>
          <span className="text-xs text-muted-foreground">You said you paid it.</span>
        </div>
      ) : null}
    </Card>
  );
}

/** A kitchen without money: how much the person ate this month, in the same place as the hero. */
function MealsHero({ statement: s }: { statement: MealStatementDto | undefined }) {
  const { boot } = useWorkspace();
  const month = monthLong(boot.currentMonth);
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, n) => a + n, 0);
  const extras = s ? sum(s.counts.addOns) : 0;
  const changes = s ? sum(s.counts.swaps) : 0;
  const specials = s ? sum(s.counts.optIns) : 0;
  return (
    <Card aria-labelledby="hero-title">
      <CardHeader>
        <CardDescription>{month}</CardDescription>
        <CardTitle>
          <h2 id="hero-title" className="text-2xl font-[650] tracking-tight">
            {s ? plural(s.counts.meals, "meal") : "No meals yet"}
          </h2>
        </CardTitle>
      </CardHeader>
      {s ? (
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {[
              plural(s.counts.leave, "skipped day"),
              extrasWords(extras),
              changes > 0 ? plural(changes, "plate change") : null,
              specials > 0 ? `${plural(specials, "special")} joined` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            {s.basis === "Projected" ? ". Projected to month end." : "."}
          </p>
        </CardContent>
      ) : null}
    </Card>
  );
}

/** What the reader's own changes need: their rule, the choice data of the next two weeks, and a way to write. */
interface Own {
  me: { id: string; name: string; activeFrom: IsoDate | null; activeTo: IsoDate | null } | null;
  src: ChoiceSource;
  rule: PlateRule;
}

/** A Skip or Join at once, with Undo; and taking one back. They share what is written and what is said. */
function useOwnEntries(src: ChoiceSource) {
  const ws = useWorkspace();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, f: () => Promise<void>) => {
    setBusy(key);
    try {
      await f();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    } finally {
      setBusy(null);
    }
  };
  /** Writes an entry and offers Undo (which deletes it). */
  const add = (key: string, body: Record<string, unknown>, message: string) =>
    run(key, async () => {
      const { data } = await api.post<{ id: string }>(`${ws.api}/log`, body);
      src.refresh();
      toast.undo(message, async () => {
        try {
          await api.del(`${ws.api}/log/${data.id}`);
          src.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Could not undo that.");
        }
      });
    });
  /** Deletes an entry and offers Undo (which writes it again). */
  const take = (key: string, entry: LogEntryDto, message: string) =>
    run(key, async () => {
      await api.del(`${ws.api}/log/${entry.id}`);
      src.refresh();
      toast.undo(message, async () => {
        try {
          await api.post(`${ws.api}/log`, {
            date: entry.date,
            personId: entry.personId,
            allConsumers: false,
            action: entry.action,
            serviceId: entry.serviceId,
            itemId: entry.itemId,
            swapTo: entry.swapTo,
            qty: entry.qty,
            specialId: entry.specialId,
            note: entry.note,
          });
          src.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Could not undo that.");
        }
      });
    });
  return { busy, add, take, writable: ws.writable };
}

/**
 * The next days the person eats (not "Lunch · not served" on a weekend), each meal with what is on the plate. Skip acts
 * at once with Undo. Change opens the plate sheet where the kitchen lets members change a plate; where the cook
 * records changes it says so, and a change that waits for the cook shows as an ask that can be withdrawn.
 */
function NextMeals({ me, src, rule, only }: Own & { only?: IsoDate | undefined }) {
  const ws = useWorkspace();
  const { boot } = ws;
  const today = boot.today as IsoDate;
  const own = useOwnEntries(src);
  const asks = useAsks(src.refresh);
  const [changing, setChanging] = useState<{ date: IsoDate; serviceId: string } | null>(null);
  const several = everSeveral(boot);
  const data = src.data;
  // One day, the one chosen on the month's board; or the next three the person has something to do with.
  const days = only
    ? [{ date: only, slots: ownSlots(boot, only, src.log.data ?? [], boot.me.personId) }].filter(
        (d) => d.slots.length > 0,
      )
    : nextDays(boot, today, src.log.data ?? [], boot.me.personId, 3);
  const label = (d: IsoDate) => (d === today ? "Today" : relativeDay(d, today));
  const title = only
    ? `${label(only)}${label(only) === shortDay(only) ? "" : `, ${shortDay(only)}`}`
    : "Your next meals";

  const skip = (date: IsoDate, slot: DaySlot) => {
    if (!data || !me) return;
    void own.add(
      `${date}${slot.serviceId}`,
      {
        date,
        personId: me.id,
        allConsumers: false,
        action: "Leave",
        serviceId: leaveScope(data, me, date, slot.serviceId),
        itemId: null,
        qty: null,
      },
      sentence(`skipped ${slot.serviceName} ${label(date).toLowerCase()}`),
    );
  };
  const eatAgain = (date: IsoDate, slot: DaySlot) => {
    const entry = (src.log.data ?? []).find((e) => e.id === slot.leaveEntryId);
    if (entry) void own.take(`${date}${slot.serviceId}`, entry, `${slot.serviceName} is back on.`);
  };

  return (
    <Card aria-labelledby="next-title">
      <CardHeader>
        <CardTitle>
          <CardHeading id="next-title">{title}</CardHeading>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {!src.log.data && !src.log.error ? (
          <PageSkeleton loading variant="list" />
        ) : !boot.menu ? (
          <p className="text-sm text-muted-foreground">There is no menu yet.</p>
        ) : days.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {only
              ? "Nothing is served to you this day."
              : "Nothing is served in the next two weeks."}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {days.map((d) => (
              <section key={d.date} aria-label={label(d.date)}>
                <h3 className={only ? "sr-only" : "text-sm font-medium text-muted-foreground"}>
                  {label(d.date)}
                  {d.date !== today && label(d.date) !== shortDay(d.date) ? (
                    <span className="font-normal"> · {shortDay(d.date)}</span>
                  ) : null}
                </h3>
                <ul className="divide-y">
                  {d.slots.map((s) => {
                    const choices = data && me ? plateChoices(data, me, d.date, s.serviceId) : null;
                    const plate = data && me ? plateOf(data, me, d.date, s.serviceId) : null;
                    const mine = asksFor(boot.requests, boot.me.personId, d.date);
                    const mealId = choices?.special ? specialItem(choices.special) : s.mealId;
                    const options = !!choices?.slots.some(
                      (x) => x.swaps.length > 0 || x.maxQty !== null,
                    );
                    return (
                      <li key={s.serviceId} className="flex flex-col gap-2 py-2">
                        <div className="flex items-center justify-between gap-3">
                          <span className="min-w-0">
                            {several ? <span className="font-medium">{s.serviceName}</span> : null}
                            {mealId ? (
                              <span className={several ? "text-muted-foreground" : "font-medium"}>
                                {several ? " · " : ""}
                                {itemName(boot, mealId)}
                                {choices?.special ? (
                                  <span className="font-normal text-muted-foreground">
                                    {" "}
                                    (a special, instead of {itemName(boot, choices.menuMealId)})
                                  </span>
                                ) : null}
                              </span>
                            ) : null}
                            {s.state === "holiday" ? (
                              <span className="block text-sm text-muted-foreground">
                                Holiday: {s.holiday}
                              </span>
                            ) : s.state === "off" ? (
                              <span className="block text-sm text-muted-foreground">
                                Not cooking
                              </span>
                            ) : null}
                          </span>
                          {d.date < today ? (
                            s.state === "leave" ? (
                              <span className="text-sm text-muted-foreground">Skipped</span>
                            ) : null
                          ) : s.state === "served" ? (
                            <span className="flex shrink-0 items-center gap-2">
                              {rule !== "staff" && options ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={!ws.writable}
                                  aria-label={`Change your plate for ${s.serviceName} ${label(d.date).toLowerCase()}`}
                                  onClick={() =>
                                    setChanging({ date: d.date, serviceId: s.serviceId })
                                  }
                                >
                                  Change
                                </Button>
                              ) : null}
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!ws.writable || own.busy === `${d.date}${s.serviceId}`}
                                aria-label={`Skip ${s.serviceName} ${label(d.date).toLowerCase()}`}
                                onClick={() => skip(d.date, s)}
                              >
                                Skip
                              </Button>
                            </span>
                          ) : s.state === "leave" ? (
                            <span className="flex items-center gap-2">
                              <span className="text-sm text-muted-foreground">Skipped</span>
                              {s.leaveEntryId ? (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={!ws.writable || own.busy === `${d.date}${s.serviceId}`}
                                  aria-label={`Eat ${s.serviceName} ${label(d.date).toLowerCase()} after all`}
                                  onClick={() => eatAgain(d.date, s)}
                                >
                                  Undo
                                </Button>
                              ) : null}
                            </span>
                          ) : null}
                        </div>
                        {s.state === "served" && plate && plate.lines.length > 0 ? (
                          <PlateSummary words={boot} plate={plate} />
                        ) : null}
                        {s.state === "served"
                          ? (choices?.optIns ?? [])
                              .filter((o) => o.joined)
                              .map((o) => (
                                <p key={o.special.id} className="text-sm text-muted-foreground">
                                  You joined the special: {specialWhat(boot, o.special)}
                                </p>
                              ))
                          : null}
                        {s.state === "served"
                          ? mine
                              .filter((r) => r.serviceId === null || r.serviceId === s.serviceId)
                              .map((r) => (
                                <div
                                  key={r.id}
                                  className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
                                >
                                  <StatusBadge status="pending" label="Asked, waiting" />
                                  <span>{requestWords(boot, r, today)}</span>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={!ws.writable || asks.busyId === r.id}
                                    onClick={() => void asks.withdraw(r.id)}
                                  >
                                    Withdraw
                                  </Button>
                                </div>
                              ))
                          : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {rule === "staff" ? (
              <p className="text-sm text-muted-foreground">
                Your cook records plate changes. Tell them what you would like.
              </p>
            ) : null}
            <Button
              variant="link"
              className="h-auto self-start p-0"
              render={<Link href={`${ws.base}/meals`} />}
              nativeButton={false}
            >
              More ways to change a meal
            </Button>
          </div>
        )}
      </CardContent>
      {changing && data ? (
        <PlateDialog
          open
          onOpenChange={(o) => !o && setChanging(null)}
          data={data}
          person={me ? { ...me } : null}
          date={changing.date}
          serviceId={changing.serviceId}
          onChanged={src.refresh}
        />
      ) : null}
    </Card>
  );
}

/** The body that writes an entry again, as it was: what Undo puts back. */
const again = (e: LogEntryDto) => ({
  date: e.date,
  personId: e.personId,
  allConsumers: false,
  action: e.action,
  serviceId: e.serviceId,
  itemId: e.itemId,
  swapTo: e.swapTo,
  qty: e.qty,
  specialId: e.specialId,
  note: e.note,
});

/** The run of days changed from the board since its notice came up: how many each way, and how to undo them. */
interface Run {
  /** Each day changed, in the words of the step it came to. */
  days: Map<IsoDate, string>;
  undo: (() => Promise<void>)[];
}
const RUN_TOAST = "board-run";
/** How long after the last tap on a day its step is written: long enough for a few quick taps. */
const TAP_SETTLE_MS = 900;

/**
 * The person's days as a board, the one the home page shows with a sample month, and the day last tapped beside it
 * (under it on a phone and a tablet), with what else can be done about it. Two weeks or the month, as chosen: two
 * weeks on a phone and a tablet to start, so the tiles are not crammed, and the month on a wide screen; a month on a
 * phone is each day's number and colour, with a key. A tap on a day still open to change skips it, or has it back;
 * the taps of a run share one notice with one Undo. A day gone by, or past the cut-off, only opens.
 */
function MealMonth({ me, rule }: Pick<Own, "me" | "rule">) {
  const ws = useWorkspace();
  const { boot } = ws;
  const today = boot.today as IsoDate;
  const wide = useMediaQuery("(min-width: 1024px)");
  const narrow = useIsNarrow();
  const workDays = boot.policy.workingDays as readonly Weekday[];
  const current = boot.currentMonth as Month;
  const lo = monthStart(addMonths(current, -1));
  const hi = monthEnd(addMonths(current, 1));
  const [view, setView] = useState<"weeks" | "month">(wide ? "month" : "weeks");
  const startWeeks = () => mondayOf(nextWorkingDay(today, boot.policy.workingDays));
  const [month, setMonth] = useState<Month>(current);
  const [from, setFrom] = useState<IsoDate>(startWeeks);
  const isMonth = view === "month";
  const rows = isMonth ? weeks(month, workDays) : fortnight(from, workDays);
  const first = rows[0]?.[0] ?? today;
  const last = rows.at(-1)?.at(-1) ?? today;
  const src = useChoiceData(first, last);
  // What each day costs the person, from their own ledger, for the one or two months in view.
  const priced = boot.workspace.moneyEnabled;
  // The month on a month's board (its first and last rows run into the months either side); on two weeks, the
  // one or two months they fall in.
  const m1 = isMonth ? month : monthOf(first);
  const m2 = isMonth ? month : monthOf(last);
  const l1 = useRead<LedgerDto>(
    priced && me ? `${ws.api}/ledger?month=${m1}&person=${me.id}` : null,
  );
  const l2 = useRead<LedgerDto>(
    priced && me && m2 !== m1 ? `${ws.api}/ledger?month=${m2}&person=${me.id}` : null,
  );
  const costs = new Map<string, number>();
  for (const r of [...(l1.data?.rows ?? []), ...(l2.data?.rows ?? [])] as readonly {
    date: string;
    rowTotal?: number;
  }[])
    if (r.rowTotal !== undefined) costs.set(r.date, (costs.get(r.date) ?? 0) + r.rowTotal);
  const reload = () => {
    src.refresh();
    l1.reload();
    l2.reload();
  };
  const entries = src.log.data ?? [];
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const dataRef = useRef(src.data);
  dataRef.current = src.data;
  const data = src.data;
  const [picked, setPicked] = useState<IsoDate | null>(null);
  const run = useRef<Run>({ days: new Map(), undo: [] });
  // The step a tap has put each day on, until the kitchen's log says so; the timers that write them, one a day; each
  // day's writes in order; and the days written whose log has not come back yet.
  const [pending, setPendingState] = useState<Record<IsoDate, number>>({});
  const pendingRef = useRef<Record<IsoDate, number>>({});
  const setPending = (next: (p: Record<IsoDate, number>) => Record<IsoDate, number>) => {
    pendingRef.current = next(pendingRef.current);
    setPendingState(pendingRef.current);
  };
  const timers = useRef(new Map<IsoDate, ReturnType<typeof setTimeout>>());
  const chain = useRef(new Map<IsoDate, Promise<void>>());
  const written = useRef(new Set<IsoDate>());
  // Once the log comes back with a day written, the day is shown from the log again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the log arriving is the moment
  useEffect(() => {
    if (written.current.size === 0) return;
    const done = written.current;
    written.current = new Set();
    setPending((p) =>
      Object.fromEntries(Object.entries(p).filter(([d]) => !done.has(d as IsoDate))),
    );
  }, [src.log.data]);
  const [several, setSeveral] = useState(false);
  const shown = (d: IsoDate) => (isMonth ? monthOf(d) === month : true);
  const inView = (d: IsoDate) => shown(d) && d >= first && d <= last;
  // The day the card shows: the one tapped, else the first from today the person has something to do with, else
  // the first such day in view.
  const own = (d: IsoDate) => (me ? ownSlots(boot, d, entries, me.id).length > 0 : false);
  const opening = me ? nextDays(boot, today, entries, me.id, 1)[0]?.date : undefined;
  const firstInView = rows.flat().find((d) => inView(d) && own(d)) ?? null;
  const day =
    picked && inView(picked) ? picked : opening && inView(opening) ? opening : firstInView;
  // A day a member may still change: from today, and before the kitchen's cut-off (to the day; the server knows
  // the hour, and says so when it is too late).
  const cut = boot.policy.exceptionCutoff;
  const isOpen = (d: IsoDate) => d >= today && (cut ? addDays(d, -cut.daysBefore) >= today : true);
  const canFlip = (d: IsoDate) => ws.writable && isOpen(d);

  const step = (n: number) => {
    if (isMonth) setMonth((m) => addMonths(m, n));
    else setFrom((f) => addDays(f, 14 * n));
    setPicked(null);
  };
  const toToday = () => {
    setMonth(current);
    setFrom(startWeeks());
    setPicked(null);
  };
  const canPrev = isMonth ? month > addMonths(current, -1) : addDays(from, -1) >= lo;
  const canNext = isMonth ? month < addMonths(current, 1) : addDays(from, 14) <= hi;
  const title = isMonth ? monthLong(month) : `${dayMonth(first)} – ${dayMonth(last)}`;
  const columns = [...workDays]
    .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
    .map((w) => weekday(addDays("2024-01-07" as IsoDate, w)));

  /** What the run comes to, in one line: "Thu 7 Jan: Curry for Rice", or "Changed 3 days". */
  const runWords = () => {
    const days = [...run.current.days];
    if (days.length === 1) {
      const [d, words] = days[0] as [IsoDate, string];
      return `${shortDay(d)}: ${words}`;
    }
    return `Changed ${plural(days.length, "day")}`;
  };
  const endRun = () => {
    run.current = { days: new Map(), undo: [] };
  };
  const undoRun = async () => {
    const r = run.current;
    endRun();
    toast.dismiss(RUN_TOAST);
    try {
      for (const u of [...r.undo].reverse()) await u();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not undo that.");
    }
    reload();
  };

  // The day's meal by name, for a step's words: a special's where one replaces the menu's, so a tile never names
  // what the bill does not charge for.
  const mealOn = (d: IsoDate) =>
    me ? servedMeal(boot, data, entriesRef.current, me, d) : { name: "Meal", special: false };
  const mealName = (d: IsoDate) => mealOn(d).name;
  const name = (id: string) => itemName(boot, id);
  // The steps of a day the person eats or has skipped; a day nothing is cooked has none, so a tap there writes nothing.
  const stepsOf = (d: IsoDate) => {
    if (!me || !data) return [];
    const slots = ownSlots(boot, d, entriesRef.current, me.id);
    const eats =
      slots.some((x) => x.state === "served") ||
      (slots.length > 0 && slots.every((x) => x.state === "leave"));
    return eats ? daySteps(data, me, d, rule) : [];
  };
  /** What the board shows for a day that steps: its step now (or the one a tap has put it on), and the next. */
  const dayView = (d: IsoDate): TileView | undefined => {
    if (!me) return undefined;
    const steps = stepsOf(d);
    if (steps.length < 2) return undefined;
    const p = pending[d];
    const at = p ?? stepNow(steps, ownEntries(entries, me.id, d));
    const step = steps[at];
    if (!step) return undefined;
    const next = steps[nextStep(steps, at)];
    const kind: TileView["kind"] =
      step.kind === "leave"
        ? "leave"
        : step.kind === "meal"
          ? mealOn(d).special
            ? "swap"
            : "meal"
          : step.kind === "extra"
            ? mealOn(d).special
              ? "swap"
              : "extra"
            : "swap";
    return {
      kind,
      ...stepTile(step, mealName(d), name),
      ...(p !== undefined ? { pending: true } : {}),
      ...(next ? { next: stepWords(next, mealName(d), name) } : {}),
    };
  };

  /**
   * Writes the step a day's taps came to: the person's own entries of the day go, and the step's come, in one batch.
   * Written once the taps on a day stop, so the steps passed through write nothing; joins the run's one notice.
   */
  const write = async (d: IsoDate) => {
    const at = pendingRef.current[d];
    const facts = dataRef.current;
    if (at === undefined || !me || !facts) return;
    const steps = daySteps(facts, me, d, rule);
    const own = ownEntries(entriesRef.current, me.id, d);
    const step = steps[at];
    const settle = () =>
      setPending((p) => {
        const { [d]: _gone, ...rest } = p;
        return rest;
      });
    if (!step || stepNow(steps, own) === at) {
      settle();
      return;
    }
    const scopes = ownSlots(boot, d, entriesRef.current, me.id).map((x) =>
      leaveScope(facts, me, d, x.serviceId),
    );
    const bodies = stepBodies(
      step,
      me.id,
      d,
      scopes.includes(null) ? [null] : [...new Set(scopes)],
    );
    try {
      for (const e of own) await api.del(`${ws.api}/log/${e.id}`);
      let ids: string[] = [];
      try {
        if (bodies.length > 0)
          ids = (await postJson<{ ids: string[] }>(`${ws.api}/log/batch`, { entries: bodies })).ids;
      } catch (e) {
        for (const x of own) await api.post(`${ws.api}/log`, again(x));
        throw e;
      }
      run.current.days.set(d, stepWords(step, mealName(d), name));
      run.current.undo.push(async () => {
        for (const id of ids) await api.del(`${ws.api}/log/${id}`);
        for (const x of own) await api.post(`${ws.api}/log`, again(x));
      });
      toast.run(RUN_TOAST, runWords(), undoRun, endRun);
      written.current.add(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change that day.");
      settle();
    }
    reload();
  };

  /** A tap: the day goes to its next step at once, and is written a moment after the last tap on it. */
  const tap = (d: IsoDate) => {
    setPicked(d);
    if (!me || !data || !canFlip(d)) return;
    const steps = stepsOf(d);
    if (steps.length < 2) return;
    const now = pendingRef.current[d] ?? stepNow(steps, ownEntries(entries, me.id, d));
    written.current.delete(d);
    setPending((p) => ({ ...p, [d]: nextStep(steps, now) }));
    clearTimeout(timers.current.get(d));
    timers.current.set(
      d,
      setTimeout(() => {
        const before = chain.current.get(d) ?? Promise.resolve();
        chain.current.set(
          d,
          before.then(() => write(d)),
        );
      }, TAP_SETTLE_MS),
    );
  };

  if (!me || !boot.menu) return null;
  const compact = isMonth && narrow;
  // Skip several days starts on the first day from the one chosen (or in view) that can still be skipped.
  const served = (d: IsoDate) =>
    canFlip(d) && ownSlots(boot, d, entries, me.id).some((x) => x.state === "served");
  const firstFree = rows.flat().find((d) => d >= (day ?? today) && inView(d) && served(d));
  return (
    <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1fr)_20rem]">
      <SkipRangeDialog
        open={several}
        onOpenChange={setSeveral}
        personId={me.id}
        {...(firstFree ? { from: firstFree } : {})}
        onLogged={reload}
      />
      <MonthBoard
        className="board-scope"
        compact={compact}
        label={`Your meals, ${title}`}
        title={title}
        note={
          !src.log.data
            ? "Loading your days…"
            : ws.writable
              ? "Tap a day for its next choice: another dish, a special, an extra, skipped, and round again."
              : "Tap a day to see it."
        }
        tools={
          <>
            <ToggleGroup
              variant="outline"
              aria-label="Show"
              value={[view]}
              onValueChange={(v: string[]) => {
                const next = v[0];
                if (next === "weeks" || next === "month") {
                  setView(next);
                  setPicked(null);
                }
              }}
            >
              <ToggleGroupItem value="weeks">2 weeks</ToggleGroupItem>
              <ToggleGroupItem value="month">Month</ToggleGroupItem>
            </ToggleGroup>
            <Button variant="outline" onClick={toToday}>
              Today
            </Button>
            {ws.writable ? (
              <Button variant="outline" onClick={() => setSeveral(true)}>
                Skip several days
              </Button>
            ) : null}
          </>
        }
        columns={columns}
        daysLabel={`Your meals, ${title}`}
        canPrev={canPrev}
        canNext={canNext}
        prevLabel={isMonth ? "Previous month" : "Two weeks before"}
        nextLabel={isMonth ? "Next month" : "Two weeks after"}
        onPrev={() => step(-1)}
        onNext={() => step(1)}
        onPick={tap}
        rows={boardTiles(
          boot,
          data,
          entries,
          me,
          rows,
          shown,
          today,
          day,
          isOpen,
          ws.writable,
          (d) => costs.get(d),
          dayView,
        )}
      >
        {compact ? (
          <ul className="board-key" aria-hidden="true">
            <li>
              <i className="k-open" /> To come
            </li>
            <li>
              <i className="k-frozen" /> Gone by
            </li>
            <li>
              <i className="k-leave" /> Skipped
            </li>
            <li>
              <i className="k-swap" /> Special
            </li>
            <li>
              <i className="k-off" /> No cooking
            </li>
            <li>
              <i className="k-extra" /> Extras
            </li>
          </ul>
        ) : null}
      </MonthBoard>
      {day ? (
        <NextMeals me={me} src={src} rule={rule} only={day} />
      ) : (
        <Card>
          <CardHeader>
            <CardDescription>Nothing is served to you in these days.</CardDescription>
          </CardHeader>
        </Card>
      )}
    </div>
  );
}

/**
 * The specials coming up for the person: one they may join ("Fish fry, Fri 4 Dec · ₹70" with "Count me in") and one
 * the cook serves to everyone ("Sat 5 Dec: Biryani instead of Thali" with "Skip it"). Each acts at once and offers Undo.
 * Shown above the next meals when one is within two days.
 */
function Specials({ me, src }: Own) {
  const ws = useWorkspace();
  const { boot } = ws;
  const today = boot.today as IsoDate;
  const own = useOwnEntries(src);
  const data = src.data;
  const list = data && me ? upcomingSpecials(data, me, today) : [];
  if (list.length === 0 || !me) return null;
  return (
    <Card aria-labelledby="specials-title">
      <CardHeader>
        <CardTitle>
          <CardHeading id="specials-title">Specials</CardHeading>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {list.map((u) => {
            const sp = u.special;
            const meal = specialWhat(boot, sp);
            const when = `${relativeDay(sp.date, today)}${relativeDay(sp.date, today) === shortDay(sp.date) ? "" : ` · ${shortDay(sp.date)}`}`;
            const where = everSeveral(boot) ? ` · ${serviceName(boot, sp.serviceId)}` : "";
            const key = sp.id;
            const entries = src.log.data ?? [];
            return (
              <li key={sp.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="font-medium">{meal}</span>
                  <span className="block text-sm text-muted-foreground">
                    {u.mode === "replace"
                      ? `${when}${where}: instead of ${itemName(boot, data ? (plateChoices(data, me, sp.date, sp.serviceId)?.menuMealId ?? null) : null)}`
                      : `${when}${where}`}
                    {ws.money && sp.amount !== null ? (
                      <>
                        {" · "}
                        <Money paise={sp.amount} />
                      </>
                    ) : null}
                    {sp.late && u.mode === "replace" ? " · skip it free" : ""}
                  </span>
                </span>
                {u.mode === "optin" ? (
                  u.skipping ? (
                    <span className="text-sm text-muted-foreground">Skipping</span>
                  ) : (
                    <Button
                      variant={u.joined ? "secondary" : "outline"}
                      size="sm"
                      aria-pressed={u.joined}
                      disabled={!ws.writable || own.busy === key}
                      onClick={() => {
                        const join = entries.find((e) => e.id === u.joinEntryId);
                        if (u.joined && join) void own.take(key, join, `You are off ${meal}.`);
                        else
                          void own.add(
                            key,
                            {
                              date: sp.date,
                              personId: me.id,
                              allConsumers: false,
                              action: "Join",
                              serviceId: sp.serviceId,
                              itemId: null,
                              specialId: sp.id,
                              qty: null,
                            },
                            `You are in for ${meal}.`,
                          );
                      }}
                    >
                      {u.joined ? "Joined" : "Count me in"}
                    </Button>
                  )
                ) : u.skipping ? (
                  <span className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">Skipped</span>
                    {u.skipEntryId && entries.some((e) => e.id === u.skipEntryId) ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!ws.writable || own.busy === key}
                        onClick={() => {
                          const e = entries.find((x) => x.id === u.skipEntryId);
                          if (e) void own.take(key, e, `${meal} is back on for you.`);
                        }}
                      >
                        Undo
                      </Button>
                    ) : null}
                  </span>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!ws.writable || own.busy === key || !data}
                    onClick={() =>
                      data
                        ? void own.add(
                            key,
                            {
                              date: sp.date,
                              personId: me.id,
                              allConsumers: false,
                              action: "Leave",
                              serviceId: leaveScope(data, me, sp.date, sp.serviceId),
                              itemId: null,
                              qty: null,
                            },
                            `Skipped ${meal} on ${shortDay(sp.date)}.`,
                          )
                        : undefined
                    }
                  >
                    Skip it
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * A service that is on request counts nobody until they are added for a day: here the person adds themselves to
 * the days they want it, and takes themselves off again, each with Undo.
 */
function OnRequest({ me }: Own) {
  const ws = useWorkspace();
  const { boot } = ws;
  const today = boot.today as IsoDate;
  const [busy, setBusy] = useState<string | null>(null);
  if (!me) return null;
  const days = requestDays(boot, today, me.id);
  if (days.length === 0) return null;
  const set = async (d: (typeof days)[number], remove: boolean) => {
    const body = { personId: me.id, serviceId: d.serviceId, date: d.date };
    const key = `${d.serviceId}|${d.date}`;
    const send = async (off: boolean) => {
      if (off) await api.del(`${ws.api}/service-days/${me.id}/${d.serviceId}/${d.date}`);
      else await api.post(`${ws.api}/service-days`, body);
      ws.reload();
    };
    setBusy(key);
    try {
      await send(remove);
      toast.undo(
        remove
          ? `${d.serviceName} on ${shortDay(d.date)} is off.`
          : `${d.serviceName} on ${shortDay(d.date)} is on.`,
        async () => {
          try {
            await send(!remove);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Could not undo that.");
          }
        },
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    } finally {
      setBusy(null);
    }
  };
  const services = [...new Set(days.map((d) => d.serviceId))];
  return (
    <Card aria-labelledby="request-title">
      <CardHeader>
        <CardTitle>
          <CardHeading id="request-title">On request</CardHeading>
        </CardTitle>
        <CardDescription>
          {services.length === 1
            ? `${days[0]?.serviceName} is only cooked for those who ask. Pick the days you want it.`
            : "These are only cooked for those who ask. Pick the days you want them."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {days.map((d) => {
            const key = `${d.serviceId}|${d.date}`;
            const when =
              relativeDay(d.date, today) === shortDay(d.date)
                ? shortDay(d.date)
                : `${relativeDay(d.date, today)} · ${shortDay(d.date)}`;
            return (
              <li key={key} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="font-medium">
                    {services.length > 1 ? `${d.serviceName}: ` : ""}
                    {d.mealName ?? d.serviceName}
                  </span>
                  <span className="block text-sm text-muted-foreground">{when}</span>
                </span>
                <Button
                  variant={d.added ? "secondary" : "outline"}
                  size="sm"
                  aria-pressed={d.added}
                  disabled={!ws.writable || busy === key}
                  onClick={() => void set(d, d.added)}
                >
                  {d.added ? "Added" : "Add"}
                </Button>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

/** The kinds of record that are about the person (U21): their meals, payments and bills, not the kitchen's own edits. */
const ABOUT_ME = new Set(["meal", "payment", "bill"]);

/** The last three things that happened to the person's own meals, payments and bills, worded as History words them. */
function Recent() {
  const ws = useWorkspace();
  const res = useRead<{ events: HistoryEventDto[] }>(`${ws.api}/history?limit=30`);
  // On a phone the card stands alone and keeps to three. Beside this month's bill it is as tall as the bill, and
  // holds as many whole entries as that height has room for: the list takes no height of its own, so it cannot
  // make the row taller, and an entry that would be cut is hidden rather than shown in part.
  const narrow = useIsNarrow();
  const events = (res.data?.events ?? [])
    .filter((e) => ABOUT_ME.has(kindOf(e.text)))
    .slice(0, narrow ? 3 : 30);
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(Number.POSITIVE_INFINITY);
  const count = events.length;
  useLayoutEffect(() => {
    const el = box.current;
    if (narrow || !el || count === 0) return;
    const measure = () => {
      const rows = [...el.querySelectorAll<HTMLElement>("li")];
      const room = el.clientHeight;
      const n = rows.findIndex((r) => r.offsetTop + r.offsetHeight > room);
      setFit(n === -1 ? rows.length : n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [narrow, count]);
  const list = (
    <ul className={narrow ? "divide-y" : "absolute inset-x-0 top-0 divide-y"}>
      {events.map((e, i) => {
        const out = !narrow && i >= fit;
        return (
          <li
            key={e.id}
            aria-hidden={out || undefined}
            className={`flex items-baseline justify-between gap-3 py-2 text-sm ${out ? "invisible" : ""}`}
          >
            <span className="min-w-0">
              {pieces(e.text).map((p, j) =>
                p.bold ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one sentence never reorder
                  <strong key={j} className="font-semibold">
                    {p.text}
                  </strong>
                ) : (
                  p.text
                ),
              )}
            </span>
            <span className="shrink-0 text-muted-foreground">{ago(e.at)}</span>
          </li>
        );
      })}
    </ul>
  );
  return (
    <Card aria-labelledby="recent-title">
      <CardHeader>
        <CardTitle>
          <CardHeading id="recent-title">Recent</CardHeading>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2">
        {res.loading ? (
          <PageSkeleton loading variant="list" />
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>
        ) : narrow ? (
          list
        ) : (
          // design: at least five entries' room, so a short bill beside it does not leave Recent nearly empty
          <div ref={box} className="relative min-h-52 flex-1 overflow-hidden">
            {list}
          </div>
        )}
        <Link
          href={`${ws.base}/history`}
          className="touch-target mt-auto self-start text-sm underline-offset-4 hover:underline"
        >
          See all
        </Link>
      </CardContent>
    </Card>
  );
}

/** The bill of the month, folded: open on a wide screen, closed on a phone so the hero and the meals stay in view. */
function ThisMonth({ statement }: { statement: StatementDto }) {
  const { boot } = useWorkspace();
  const narrow = useIsNarrow();
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? !narrow;
  return (
    <Card>
      <Collapsible open={shown} onOpenChange={setOpen}>
        <CardHeader>
          <CardTitle>
            <CollapsibleTrigger
              render={
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              }
            >
              <CardHeading>This month</CardHeading>
              <ChevronDownIcon
                aria-hidden="true"
                className={`size-4 transition-transform ${shown ? "rotate-180" : ""}`}
              />
            </CollapsibleTrigger>
          </CardTitle>
        </CardHeader>
        <CollapsibleContent>
          <CardContent>
            <StatementBody statement={statement} name={boot.me.name} />
          </CardContent>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

/**
 * The consumer's Home: what they owe above the fold, this month's bill folded under it, the next three days of meals
 * with a Skip on each, and the latest things done to their records.
 */
export function ConsumerHome() {
  const ws = useWorkspace();
  const { boot } = ws;
  const mine = boot.statements.find((s) => s.personId === boot.me.personId);
  const money = mine && isMoneyStatement(mine) ? mine : undefined;
  const today = boot.today as IsoDate;
  const src = useChoiceData(today, addDays(today, 14));
  const person = boot.people.find((p) => p.id === boot.me.personId);
  const own: Own = {
    me: person
      ? {
          id: person.id,
          name: person.name,
          activeFrom: person.activeFrom,
          activeTo: person.activeTo,
        }
      : null,
    src,
    rule: boot.policy.plateChanges?.who ?? "direct",
  };
  return (
    <>
      <PageHeader
        title={boot.workspace.name}
        documentTitle="Home"
        description={`Hello, ${boot.me.name}. ${weekdayDay(boot.today)}`}
      />
      <div className="flex flex-col gap-4">
        {ws.money ? (
          <Hero statement={money} />
        ) : (
          <MealsHero statement={mine && !isMoneyStatement(mine) ? mine : undefined} />
        )}
        <MealMonth me={own.me} rule={own.rule} />
        {/* The rest flows two to a row; a card with nothing to say takes no place. */}
        <div className="grid gap-4 @2xl:grid-cols-2">
          <Specials {...own} />
          <OnRequest {...own} />
          {ws.money && money ? <ThisMonth statement={money} /> : null}
          <SharesTotals />
          <Recent />
        </div>
        {/* The week's menu is as wide as the page, so the two columns above end at about the same height. */}
        <MenuCard />
      </div>
    </>
  );
}
