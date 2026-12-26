import {
  addMonths,
  financialYearLabel,
  financialYearOf,
  financialYearStart,
  isMoneyStatement,
  type MealStatementDto,
  type StatementDto,
} from "@alimentation/core";
import { useMemo } from "react";
import { Money } from "@/components/app";
import { useRead } from "@/hooks/use-read";
import { useWorkspace } from "../context.tsx";

/**
 * What the kitchen has billed and collected so far this financial year (WP-L): from the first month of the year the
 * kitchen chose, to this month. The year starts where the region says (April for India, January elsewhere), so it
 * is the year the kitchen's own books close on, not the calendar's.
 */
export function YearToDate() {
  const ws = useWorkspace();
  const { boot } = ws;
  const { fyStartMonth } = boot.workspace.locale;
  const year = financialYearOf(boot.currentMonth, fyStartMonth);
  const months = useMemo(() => {
    const first = financialYearStart(year, fyStartMonth);
    const from = boot.months[0] && boot.months[0] > first ? boot.months[0] : first;
    const out: string[] = [];
    for (let m = from; m <= boot.currentMonth; m = addMonths(m, 1)) out.push(m);
    return out;
  }, [year, fyStartMonth, boot.months, boot.currentMonth]);
  const res = useRead<(StatementDto | MealStatementDto)[]>(
    ws.money && boot.menu && boot.rateCard
      ? `${ws.api}/statements?months=${months.join(",")}`
      : null,
  );
  const money = useMemo(() => (res.data ?? []).filter(isMoneyStatement), [res.data]);
  if (!res.data) return null;
  const billed = money.reduce((n, s) => n + s.billed, 0);
  const paid = money.reduce((n, s) => n + s.paid, 0);
  return (
    <section
      aria-label="This financial year"
      className="flex flex-wrap items-baseline gap-x-8 gap-y-2 rounded-xl border bg-card px-4 py-3"
    >
      <h2 className="w-full text-sm font-medium text-muted-foreground">
        Financial year {financialYearLabel(year, fyStartMonth)}, to date
      </h2>
      <p className="flex flex-col">
        <span className="text-sm text-muted-foreground">Billed</span>
        <span className="text-xl font-[650] tabular-nums">
          <Money paise={billed} />
        </span>
      </p>
      <p className="flex flex-col">
        <span className="text-sm text-muted-foreground">Collected</span>
        <span className="text-xl font-[650] tabular-nums">
          <Money paise={paid} />
        </span>
      </p>
    </section>
  );
}
