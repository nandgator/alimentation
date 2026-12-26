import {
  addDays,
  addMonths,
  type HistoryEventDto,
  type IsoDate,
  isMoneyStatement,
  type LogEntryDto,
  type MealStatementDto,
  type Month,
  monthEnd,
  monthOf,
  monthStart,
  plateChoices,
  type StatementDto,
  type Weekday,
} from "@alimentation/core";
import { ChevronDownIcon } from "lucide-react";
import { useRef, useState } from "react";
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
import { api } from "../../../api.ts";
import { everSeveral, itemName, serviceName } from "../../../catalogue.ts";
import { ago, dayMonth, monthLong, plural, weekday } from "../../../format.ts";
import { MonthBoard } from "../../../home/Board.tsx";
import { weeks } from "../../../home/month.ts";
import { type PlateRule, requestWords } from "../../../plates.ts";
import { sentence } from "../../../words.ts";
import { dueOf, statusFor, weekdayDay } from "../bills/figures.ts";
import { CardHeading } from "../bills/StatCard.tsx";
import { StatementBody } from "../bills/StatementCard.tsx";
import { useWorkspace } from "../context.tsx";
import { kindOf, pieces } from "../history/feed.ts";
import { type ChoiceSource, useChoiceData } from "../meals/choiceData.ts";
import { nextWorkingDay } from "../meals/dates.ts";
import { asksFor, leaveScope, plateOf } from "../meals/dayPlate.ts";
import { PlateDialog } from "../meals/PlateDialog.tsx";
import { useAsks } from "../meals/useAsks.ts";
import { coveredByClaims, leftToPay } from "../payments/claims.ts";
import { PayDialog } from "../payments/PayDialog.tsx";
import { relativeDay, shortDay } from "../today/days.ts";
import { MenuCard } from "./MenuCard.tsx";
import { boardTiles, fortnight, mondayOf, ownSlots } from "./mealMonth.ts";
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
  const owing = { due: dueOf(s), claimed };
  const due = leftToPay(owing);
  const covered = coveredByClaims(owing);
  const earlier = Math.max(0, s.earlierUnpaid - s.earlierClaimed);
  const direct = boot.policy.payments === "direct";
  const canPay = ws.writable && !direct;
  const st = covered ? null : statusFor(s, boot.currentMonth);
  return (
    <Card aria-labelledby="hero-title">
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
                Waiting for the cook to confirm <Money paise={claimed} />
              </>
            ) : due > 0 ? (
              <>
                You owe <Money paise={due} />
              </>
            ) : due < 0 ? (
              <Money paise={-due} credit />
            ) : s.billed > 0 ? (
              "You're all paid up"
            ) : (
              "Nothing to pay yet"
            )}
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {earlier > 0 && due > 0 ? (
            <>
              Includes <Money paise={Math.min(earlier, due)} /> from earlier months.{" "}
            </>
          ) : null}
          {claimed > 0 && !covered ? (
            <>
              You have also said you paid <Money paise={claimed} />, waiting for the cook to
              confirm.{" "}
            </>
          ) : null}
          {s.basis === "Projected" ? "Projected to month end. " : null}
          {due < 0 ? "You have paid ahead. " : null}
        </p>
        {covered ? null : canPay ? (
          <Button
            type="button"
            size="lg"
            variant={due > 0 ? "default" : "outline"}
            className="w-full sm:w-auto sm:self-start"
            onClick={() => setPaying(true)}
          >
            I paid
          </Button>
        ) : (
          <Button
            size="lg"
            variant={due > 0 ? "default" : "outline"}
            className="w-full sm:w-auto sm:self-start"
            render={<Link href={`${ws.base}/payments`} />}
            nativeButton={false}
          >
            Pay
          </Button>
        )}
        {canPay ? <PayDialog open={paying} onOpenChange={setPaying} /> : null}
      </CardContent>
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
              plural(extras, "extra"),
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
                    const mealId = choices?.mealId ?? s.mealId;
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
                                  You joined the special: {itemName(boot, o.special.mealId)}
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
  skipped: IsoDate[];
  back: IsoDate[];
  undo: (() => Promise<void>)[];
}
const RUN_TOAST = "board-run";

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
  const entries = src.log.data ?? [];
  const data = src.data;
  const [picked, setPicked] = useState<IsoDate | null>(null);
  const [busy, setBusy] = useState<IsoDate | null>(null);
  const run = useRef<Run>({ skipped: [], back: [], undo: [] });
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
  const canFlip = (d: IsoDate) =>
    ws.writable && d >= today && (cut ? addDays(d, -cut.daysBefore) >= today : true);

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

  /** What the run comes to, in one line: "Skipped Mon 28 Dec", "Skipped 3 days, 1 back on". */
  const runWords = () => {
    const r = run.current;
    const one = (ds: IsoDate[]) =>
      ds.length === 1 ? shortDay(ds[0] as IsoDate) : plural(ds.length, "day");
    const parts = [
      r.skipped.length > 0 ? `Skipped ${one(r.skipped)}` : null,
      r.back.length > 0
        ? r.skipped.length > 0
          ? `${one(r.back)} back on`
          : `${one(r.back)} back on`
        : null,
    ].filter(Boolean);
    return sentence(parts.join(", "));
  };
  const endRun = () => {
    run.current = { skipped: [], back: [], undo: [] };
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
    src.refresh();
  };

  /** Skips a day the person eats, or has back a day they skipped; anything else only opens the day. */
  const flip = async (date: IsoDate) => {
    setPicked(date);
    if (!me || !data || !canFlip(date) || busy) return;
    const slots = ownSlots(boot, date, entries, me.id);
    const served = slots.filter((s) => s.state === "served");
    const mine = slots.filter((s) => s.state === "leave" && s.leaveEntryId);
    setBusy(date);
    try {
      if (served.length > 0) {
        const scopes = served.map((s) => leaveScope(data, me, date, s.serviceId));
        const list = scopes.includes(null) ? [null] : [...new Set(scopes)];
        const made: string[] = [];
        for (const serviceId of list) {
          const { data: r } = await api.post<{ id: string }>(`${ws.api}/log`, {
            date,
            personId: me.id,
            allConsumers: false,
            action: "Leave",
            serviceId,
            itemId: null,
            qty: null,
          });
          made.push(r.id);
        }
        run.current.skipped.push(date);
        run.current.undo.push(async () => {
          for (const id of made) await api.del(`${ws.api}/log/${id}`);
        });
      } else if (mine.length > 0 && mine.length === slots.length) {
        const gone = entries.filter((e) => mine.some((s) => s.leaveEntryId === e.id));
        for (const e of gone) await api.del(`${ws.api}/log/${e.id}`);
        run.current.back.push(date);
        run.current.undo.push(async () => {
          for (const e of gone) await api.post(`${ws.api}/log`, again(e));
        });
      } else return;
      toast.run(RUN_TOAST, runWords(), undoRun, endRun);
      src.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not change that day.");
    } finally {
      setBusy(null);
    }
  };

  if (!me || !boot.menu) return null;
  const compact = isMonth && narrow;
  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_20rem]">
      <MonthBoard
        className="board-scope"
        compact={compact}
        label={`Your meals, ${title}`}
        title={title}
        note={
          !src.log.data
            ? "Loading your days…"
            : ws.writable
              ? "Tap a day to skip it, and again to have it back."
              : "Tap a day to see it."
        }
        tools={
          <>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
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
            <Button variant="outline" size="sm" onClick={toToday}>
              Today
            </Button>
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
        onPick={(d) => void flip(d)}
        rows={boardTiles(boot, data, entries, me, rows, shown, today, day, canFlip)}
      >
        {compact ? (
          <ul className="board-key" aria-hidden="true">
            <li>
              <i className="k-open" /> Eating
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
            const meal = itemName(boot, sp.mealId);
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
  const events = (res.data?.events ?? []).filter((e) => ABOUT_ME.has(kindOf(e.text))).slice(0, 3);
  return (
    <Card aria-labelledby="recent-title">
      <CardHeader>
        <CardTitle>
          <CardHeading id="recent-title">Recent</CardHeading>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {res.loading ? (
          <PageSkeleton loading variant="list" />
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>
        ) : (
          <ul className="divide-y">
            {events.map((e) => (
              <li key={e.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  {pieces(e.text).map((p, i) =>
                    p.bold ? (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one sentence never reorder
                      <strong key={i} className="font-semibold">
                        {p.text}
                      </strong>
                    ) : (
                      p.text
                    ),
                  )}
                </span>
                <span className="shrink-0 text-muted-foreground">{ago(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
        <Link
          href={`${ws.base}/history`}
          className="touch-target self-start text-sm underline-offset-4 hover:underline"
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
        <div className="grid items-start gap-4 @2xl:grid-cols-2">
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
