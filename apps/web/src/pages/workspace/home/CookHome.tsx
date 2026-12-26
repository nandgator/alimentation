import { addDays, type IsoDate, isMoneyStatement } from "@alimentation/core";
import { CalendarCheckIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, LabelList, XAxis, YAxis } from "recharts";
import { Link, useLocation } from "wouter";
import { Money, PageHeader } from "@/components/app";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Progress, ProgressLabel } from "@/components/ui/progress";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money as moneyText, weekday } from "../../../format.ts";
import { servedRows, weekdayDay } from "../bills/figures.ts";
import { CardHeading, StatCard } from "../bills/StatCard.tsx";
import { useWorkspace } from "../context.tsx";
import { useChoiceData } from "../meals/choiceData.ts";
import { longDay } from "../today/days.ts";
import { RangePicker } from "./RangePicker.tsx";
import { useHomeRange } from "./range.ts";
import { weekAhead } from "./weekAhead.ts";

const WEEK: ChartConfig = { eating: { label: "Eating", color: "var(--chart-1)" } };

/**
 * The cook's Home: the next seven days to plan for (a tap on a day opens it on Today), today and this month in
 * figures, and the plates of this month by meal. All of it is what the cook can already see on Today and Payments.
 */
export function CookHome() {
  const ws = useWorkspace();
  const { boot } = ws;
  const [, go] = useLocation();
  const today = boot.today as IsoDate;
  const src = useChoiceData(today, addDays(today, 6));
  const days = useMemo(
    () =>
      src.known && src.log.data
        ? weekAhead(
            { ...boot, specials: [...(src.data?.specials ?? boot.specials)] },
            src.known,
            src.log.data,
            today,
          )
        : null,
    [boot, src.known, src.log.data, src.data?.specials, today],
  );

  // The months picked: this one unless the address says others. Today and the week ahead are always about now.
  const range = useHomeRange();
  const loading = range.statements === null;
  const statements = range.statements ?? [];
  // Some of it is still to come: this month is in the range, and its days ahead are counted as they are planned.
  const projected = range.hasNow && statements.some((s) => s.basis === "Projected");
  const meals = statements.reduce((n, s) => n + s.counts.meals, 0);
  const skipped = statements.reduce((n, s) => n + s.counts.leave, 0);
  const plates = useMemo(
    () => servedRows(boot, statements).filter((r) => r.group === "Meals"),
    [boot, statements],
  );
  const waiting = boot.pendingClaims ?? 0;
  // What the month has earned so far, what it comes to by its end, and what of it has come in.
  const money = statements.filter(isMoneyStatement);
  const soFar = money.reduce((n, s) => n + s.actualToDate, 0);
  const byEnd = money.reduce((n, s) => n + s.billed, 0);
  const received = money.reduce((n, s) => n + s.paid, 0);
  const todayCaption = days?.[0]?.closed
    ? `Closed: ${days[0].closed}`
    : days?.[0]?.skipping
      ? `${days[0].skipping} skipping`
      : "People with a meal";
  const shown = range.onlyNow ? "this month" : `in ${range.label}`;
  const wait = (n: ReactNode) => (loading ? "…" : n);

  const week = (days ?? []).map((d, i) => ({
    ...d,
    label: i === 0 ? "Today" : `${weekday(d.date)} ${Number(d.date.slice(8))}`,
    // A working day says its count over its bar; a closed day says "off" under its name instead.
    count: d.closed ? "" : String(d.eating),
  }));

  return (
    <>
      <PageHeader
        title={boot.workspace.name}
        documentTitle="Home"
        description={weekdayDay(boot.today)}
        actions={
          <>
            <RangePicker range={range} />
            <Button
              nativeButton={false}
              render={<Link href={`${ws.base}/today`} />}
              icon={<CalendarCheckIcon />}
            >
              Open Today
            </Button>
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {/* design: on a phone the first figure is across the page and the other two share a row under it (P-HOME-01) */}
        <section
          aria-label="Today and this month"
          className="grid grid-cols-2 gap-3 @xl:grid-cols-3"
        >
          {ws.money && money.length > 0 ? (
            <>
              <StatCard
                label={`Earned ${shown}`}
                className="col-span-2 @xl:col-span-1"
                href={`${ws.base}/payments`}
                caption={
                  loading
                    ? undefined
                    : [
                        range.hasNow && byEnd > soFar ? `${moneyText(byEnd)} by month end` : null,
                        `${moneyText(received)} received`,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                }
              >
                {wait(<Money paise={soFar} />)}
              </StatCard>
              <StatCard
                label="Payments to confirm"
                href={`${ws.base}/payments`}
                caption={waiting === 0 ? "Nothing waiting for you" : "Waiting for you"}
                figureClassName="text-2xl @xl:text-3xl"
              >
                {waiting}
              </StatCard>
              <StatCard
                label="Eating today"
                href={`${ws.base}/today`}
                caption={todayCaption}
                figureClassName="text-2xl @xl:text-3xl"
              >
                {days?.[0]?.eating ?? "…"}
              </StatCard>
            </>
          ) : (
            <>
              <StatCard
                label="Eating today"
                className="col-span-2 @xl:col-span-1"
                href={`${ws.base}/today`}
                caption={todayCaption}
              >
                {days?.[0]?.eating ?? "…"}
              </StatCard>
              <StatCard
                label={`Meals ${shown}`}
                caption={projected ? "Projected to month end" : undefined}
                figureClassName="text-2xl @xl:text-3xl"
              >
                {wait(meals)}
              </StatCard>
              <StatCard
                label={range.onlyNow ? "Skipped days" : `Skipped days ${shown}`}
                figureClassName="text-2xl @xl:text-3xl"
              >
                {wait(skipped)}
              </StatCard>
            </>
          )}
        </section>

        <div className="grid gap-4 @3xl:grid-cols-[3fr_2fr]">
          <Card aria-labelledby="week-title">
            <CardHeader>
              <CardTitle>
                <CardHeading id="week-title">The next 7 days</CardHeading>
              </CardTitle>
              <CardDescription>
                People eating each day, every meal together. Tap a day to open it.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ChartContainer
                config={WEEK}
                className="aspect-auto h-56 w-full"
                role="group"
                aria-label="People eating on each of the next 7 days"
                data-testid="week-chart"
              >
                <BarChart
                  data={week}
                  accessibilityLayer
                  margin={{ left: 0, right: 4, top: 20 }}
                  onClick={(e) => {
                    const d = week[Number(e?.activeTooltipIndex ?? -1)];
                    if (d) go(`${ws.base}/today?date=${d.date}`);
                  }}
                >
                  <CartesianGrid vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    height={40}
                    // Every day is named, on a phone too: a day without its name is a bar nobody can place.
                    interval={0}
                    // The day, and under it "off" for a day nobody is served: an empty bar says nothing by itself.
                    tick={({ x, y, payload, index }) => (
                      <text
                        x={x}
                        y={y}
                        dy={8}
                        textAnchor="middle"
                        className="fill-muted-foreground"
                      >
                        <tspan x={x}>{payload.value}</tspan>
                        {week[index]?.closed ? (
                          <tspan x={x} dy={16} className="fill-muted-foreground italic">
                            off
                          </tspan>
                        ) : null}
                      </text>
                    )}
                  />
                  <YAxis hide allowDecimals={false} />
                  <ChartTooltip
                    cursor={false}
                    content={
                      <ChartTooltipContent
                        labelFormatter={(_, p) => {
                          const d = p?.[0]?.payload as (typeof week)[number] | undefined;
                          return d ? longDay(d.date) : "";
                        }}
                        formatter={(value, _name, item) => {
                          const d = item?.payload as (typeof week)[number] | undefined;
                          return (
                            <span className="tabular-nums">
                              {d?.closed
                                ? `Closed: ${d.closed}`
                                : `${value} eating${d?.skipping ? ` · ${d.skipping} skipping` : ""}`}
                            </span>
                          );
                        }}
                      />
                    }
                  />
                  <Bar
                    dataKey="eating"
                    fill="var(--color-eating)"
                    radius={3}
                    className="cursor-pointer"
                  >
                    {week.map((d) => (
                      <Cell key={d.date} fillOpacity={d.closed ? 0 : 1} />
                    ))}
                    <LabelList
                      dataKey="count"
                      position="top"
                      className="fill-muted-foreground tabular-nums"
                    />
                  </Bar>
                </BarChart>
              </ChartContainer>
              {/* The chart's figures for a screen reader: a bare table, as the kit's wraps it in a box that scrolls. */}
              <table className="sr-only">
                <TableHeader>
                  <TableRow>
                    <TableHead>Day</TableHead>
                    <TableHead>Eating</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {week.map((d) => (
                    <TableRow key={d.date}>
                      <TableCell>{longDay(d.date)}</TableCell>
                      <TableCell>{d.closed ? `Closed: ${d.closed}` : d.eating}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </table>
            </CardContent>
          </Card>

          <Card aria-labelledby="plates-title">
            <CardHeader>
              <CardTitle>
                <CardHeading id="plates-title">
                  {range.onlyNow ? "Plates this month" : `Plates in ${range.label}`}
                </CardHeading>
              </CardTitle>
              <CardDescription>
                {projected ? "Each meal, projected to month end." : "Each meal, as served."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Adding up the months…</p>
              ) : range.error ? (
                <p className="text-sm text-muted-foreground">
                  Those months could not be read. Try again in a moment.
                </p>
              ) : plates.length === 0 ? (
                <p className="text-sm text-muted-foreground">No plates {shown}.</p>
              ) : (
                // Each meal's share of the month's plates: its name and count on a line, the bar under them.
                <ul className="flex flex-col gap-4">
                  {plates.map((p) => (
                    <li key={p.label}>
                      <Progress
                        value={meals > 0 ? (p.count / meals) * 100 : 0}
                        aria-label={`${p.label}: ${p.count} of ${meals} plates`}
                        className="gap-2"
                      >
                        <ProgressLabel className="font-normal">{p.label}</ProgressLabel>
                        <span className="ml-auto text-sm font-medium tabular-nums">{p.count}</span>
                      </Progress>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
            {plates.length > 0 ? (
              <CardFooter className="mt-auto justify-between text-sm">
                <span className="text-muted-foreground">In all</span>
                <span className="font-medium tabular-nums">{meals}</span>
              </CardFooter>
            ) : null}
          </Card>
        </div>
      </div>
    </>
  );
}
