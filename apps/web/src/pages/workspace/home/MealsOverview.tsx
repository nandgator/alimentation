import type { MealStatementDto, StatementDto } from "@alimentation/core";
import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useRead } from "@/hooks/use-read";
import { chartMonths, servedRows } from "../bills/figures.ts";
import { MonthlyChart } from "../bills/MonthlyChart.tsx";
import { CardHeading, StatCard } from "../bills/StatCard.tsx";
import { useWorkspace } from "../context.tsx";
import type { useHomeRange } from "./range.ts";

const isMeals = (s: StatementDto | MealStatementDto): s is MealStatementDto => !("billed" in s);
const _extrasOf = (s: MealStatementDto) =>
  Object.values(s.counts.addOns).reduce((a, n) => a + n, 0) +
  Object.values(s.counts.optIns).reduce((a, n) => a + n, 0);
const sum = (xs: readonly MealStatementDto[], f: (s: MealStatementDto) => number) =>
  xs.reduce((a, s) => a + f(s), 0);

/** The Home of a kitchen without money: meals, leave days and extras, who ate how much, and the months so far. */
export function MealsOverview({
  eating,
  range: picked,
}: {
  eating: number;
  range: ReturnType<typeof useHomeRange>;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  // The chart is of the months picked, or of the six up to the one picked when it is one.
  const range = useMemo(
    () =>
      picked.months.length > 1
        ? picked.months
        : chartMonths(picked.to, boot.months[0] ?? boot.currentMonth),
    [picked.months, picked.to, boot.months, boot.currentMonth],
  );
  const six = useRead<(StatementDto | MealStatementDto)[]>(
    boot.menu ? `${ws.api}/statements?months=${range.join(",")}` : null,
  );
  const mine = useMemo(() => (picked.statements ?? []).filter(isMeals), [picked.statements]);
  const shown = picked.onlyNow ? "this month" : `in ${picked.label}`;
  const all = (six.data ?? []).filter(isMeals);
  const projected = range.map((m) => {
    const here = all.filter((s) => s.month === m);
    return here.length > 0 && here.every((s) => s.basis === "Projected");
  });
  const served = useMemo(() => servedRows(boot, mine), [boot, mine]);
  if (mine.length === 0) return null;
  return (
    <div className="flex flex-col gap-4">
      {/* design: on a phone the first figure is across the page and the other two share a row under it (P-HOME-01) */}
      <section aria-label="This month" className="grid grid-cols-2 gap-3 @xl:grid-cols-3">
        <StatCard
          label={`Meals ${shown}`}
          className="col-span-2 @xl:col-span-1"
          caption={
            picked.hasNow && mine.some((s) => s.basis === "Projected")
              ? "Projected to month end"
              : undefined
          }
        >
          {sum(mine, (s) => s.counts.meals)}
        </StatCard>
        <StatCard
          label={picked.onlyNow ? "Skipped days" : `Skipped days ${shown}`}
          figureClassName="text-2xl @xl:text-3xl"
        >
          {sum(mine, (s) => s.counts.leave)}
        </StatCard>
        <StatCard
          label="Eating today"
          href={`${ws.base}/today`}
          caption="People with a meal"
          figureClassName="text-2xl @xl:text-3xl"
        >
          {eating}
        </StatCard>
      </section>

      <Card aria-labelledby="meals-title">
        <CardHeader>
          <CardTitle>
            <CardHeading id="meals-title">Meals each month</CardHeading>
          </CardTitle>
          <CardDescription>All the people together.</CardDescription>
        </CardHeader>
        <CardContent>
          <MonthlyChart
            testId="meals-chart"
            months={range}
            projected={projected}
            series={[
              {
                key: "meals",
                label: "Meals",
                color: "var(--chart-1)",
                values: range.map((m) =>
                  sum(
                    all.filter((s) => s.month === m),
                    (s) => s.counts.meals,
                  ),
                ),
              },
            ]}
            format={(n) => String(n)}
            axis={(n) => String(n)}
            label="Meals in each of the last months"
          />
        </CardContent>
      </Card>

      {served.length > 0 ? (
        <Card aria-labelledby="served-title">
          <CardHeader>
            <CardTitle>
              <CardHeading id="served-title">What was served {shown}</CardHeading>
            </CardTitle>
            <CardDescription>
              Each meal as many times as it was served, then what people changed and added.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col divide-y">
              {served.map((r) => (
                <li key={r.key} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0">
                    {r.label}
                    {r.group === "Meals" ? null : (
                      <span className="ml-2 text-xs text-muted-foreground">{r.group}</span>
                    )}
                  </span>
                  <span className="font-medium tabular-nums">{r.count}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
