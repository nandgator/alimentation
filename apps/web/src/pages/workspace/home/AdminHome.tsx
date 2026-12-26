import { endedMonths, isMoneyStatement, type LogEntryDto } from "@alimentation/core";
import { useMemo } from "react";
import { Money, PageHeader } from "@/components/app";
import { useRead } from "@/hooks/use-read";
import { money as moneyText, monthLong } from "../../../format.ts";
import { weekdayDay } from "../bills/figures.ts";
import { StatCard } from "../bills/StatCard.tsx";
import { useWorkspace } from "../context.tsx";
import { MealsOverview } from "./MealsOverview.tsx";
import { NeedsYou } from "./NeedsYou.tsx";
import { SetupChecklist } from "./SetupChecklist.tsx";
import { SharesTotals } from "./SharesTotals.tsx";
import { TodayStrip } from "./TodayStrip.tsx";
import { daySlots, eatingToday } from "./today.ts";

/**
 * The admin's Home (NAV-12, DAT-08): the setup checklist while there is any, what needs the admin, three figures
 * with the one that matters first, and today's meals. The kitchen's name is the title and the date its line.
 */
export function AdminHome() {
  const ws = useWorkspace();
  const { boot } = ws;
  const log = useRead<LogEntryDto[]>(`${ws.api}/log?from=${boot.today}&to=${boot.today}`);
  const eating = eatingToday(daySlots(boot, boot.today, log.data ?? []));

  const money = useMemo(() => boot.statements.filter(isMoneyStatement), [boot.statements]);
  // What is unpaid is of the months that have ended; this month is not due yet, so it is a figure of its own.
  const ended = endedMonths(money);
  const soFar = money.reduce((n, s) => n + s.actualToDate, 0);
  const byEnd = money.reduce((n, s) => n + s.billed, 0);
  const paidNow = money.reduce((n, s) => n + s.paid, 0);

  return (
    <>
      <PageHeader
        title={boot.workspace.name}
        documentTitle="Home"
        description={weekdayDay(boot.today)}
      />
      <div className="flex flex-col gap-4">
        <SharesTotals />
        <SetupChecklist />
        {ws.money && money.length > 0 ? (
          // design: on a phone the first figure is across the page and the other two share a row under it (P-HOME-01)
          <section aria-label="This month" className="grid grid-cols-2 gap-3 @xl:grid-cols-3">
            <StatCard
              label="Unpaid"
              className="col-span-2 @xl:col-span-1"
              href={`${ws.base}/payments`}
              caption={
                ended.unpaid === 0
                  ? "Nothing unpaid from earlier months"
                  : ended.claimed === ended.unpaid
                    ? "All of it paid, waiting for the cook to confirm"
                    : ended.claimed > 0
                      ? `${moneyText(ended.claimed)} of it paid, waiting for the cook to confirm`
                      : "From the months that have ended"
              }
            >
              <Money paise={ended.unpaid} />
            </StatCard>
            <StatCard
              label={`${monthLong(boot.currentMonth)} so far`}
              href={`${ws.base}/bills`}
              caption={[
                byEnd > soFar ? `${moneyText(byEnd)} by month end` : "The whole month",
                paidNow > 0 ? `${moneyText(paidNow)} paid` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              figureClassName="text-2xl @xl:text-3xl"
            >
              <Money paise={soFar} />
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
        ) : null}
        {!ws.money && boot.statements.length > 0 ? <MealsOverview eating={eating} /> : null}
        <div className="grid gap-4 @2xl:grid-cols-2">
          <NeedsYou />
          <TodayStrip log={log} />
        </div>
      </div>
    </>
  );
}
