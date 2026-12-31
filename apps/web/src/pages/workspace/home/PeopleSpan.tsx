import { formatQty } from "@alimentation/core";
import { LockIcon } from "lucide-react";
import { useMemo } from "react";
import { type DataColumn, DataTable, EmptyState, Money } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { money as moneyText } from "../../../format.ts";
import { extrasWords } from "../../../words.ts";
import { PAY } from "../payments/payWords.ts";
import { type PersonSpan, spanByPerson, type useHomeRange } from "./range.ts";

/**
 * Each person over the months picked, as the workbook's dashboard lists them: meals and skipped days, and in a kitchen
 * with money what the months came to, what was paid, and what of them is still to pay.
 */
export function PeopleSpan({ range }: { range: ReturnType<typeof useHomeRange> }) {
  const rows = useMemo(() => spanByPerson(range.statements ?? []), [range.statements]);
  const money = rows.some((r) => r.money !== null);
  // The months by name, also for this month alone: "this month" would be read as the Home's own region of that name.
  const shown = `in ${range.label}`;
  // The bill of the months, to their ends: with this month in it, its days ahead are counted as planned. Paid,
  // claimed and still to pay together are this, so the row adds up; what has come so far is on the card above.
  const billedWord = range.hasNow ? "Projected" : "Billed";
  const extrasOf = (r: PersonSpan) => r.extras;
  const columns: DataColumn<PersonSpan>[] = [
    {
      id: "name",
      header: "Name",
      sort: (r) => r.name,
      search: (r) => r.name,
      cell: (r) => <span className="font-medium">{r.name}</span>,
    },
    {
      id: "meals",
      header: "Meals",
      align: "end",
      sort: (r) => r.meals,
      cell: (r) => r.meals,
    },
    {
      id: "leave",
      header: "Skipped",
      align: "end",
      sort: (r) => r.leave,
      cell: (r) => r.leave,
    },
    ...(money
      ? ([
          {
            id: "billed",
            header: billedWord,
            align: "end",
            sort: (r) => r.money?.billed ?? 0,
            cell: (r) => <Money paise={r.money?.billed ?? 0} />,
          },
          {
            id: "paid",
            header: "Paid",
            align: "end",
            sort: (r) => r.money?.paid ?? 0,
            cell: (r) => <Money paise={r.money?.paid ?? 0} />,
          },
          {
            id: "claimed",
            header: "Claimed",
            align: "end",
            sort: (r) => r.money?.claimed ?? 0,
            cell: (r) => <Money paise={r.money?.claimed ?? 0} />,
          },
          {
            id: "still",
            header: PAY.stillToPay,
            align: "end",
            sort: (r) => r.money?.still ?? 0,
            cell: (r) => <Money paise={r.money?.still ?? 0} />,
          },
        ] satisfies DataColumn<PersonSpan>[])
      : ([
          {
            id: "extras",
            header: "Extras and specials",
            align: "end",
            sort: extrasOf,
            cell: (r) => formatQty(r.extras),
          },
          {
            id: "closed",
            header: range.onlyNow ? "Month" : "Months",
            cell: (r) =>
              r.closed ? (
                <Badge variant="secondary">
                  <LockIcon aria-hidden="true" data-icon="inline-start" />
                  Locked
                </Badge>
              ) : (
                <span className="text-muted-foreground">Open</span>
              ),
          },
        ] satisfies DataColumn<PersonSpan>[])),
  ];
  return (
    <section aria-label="People" className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Each person {shown}</h2>
      <DataTable<PersonSpan>
        data={rows}
        getRowId={(r) => r.personId}
        caption={`Each person ${shown}`}
        searchLabel="Search people"
        initialSort={{ id: "name" }}
        columns={columns}
        loading={range.statements === null}
        mobile={{
          title: (r) => r.name,
          description: (r) =>
            [
              `${r.meals} meal${r.meals === 1 ? "" : "s"}`,
              `${r.leave} skipped`,
              r.money
                ? `${moneyText(r.money.billed)} ${billedWord.toLowerCase()}`
                : extrasWords(r.extras),
            ].join(" · "),
          figure: (r) => (
            <span className="text-lg font-semibold tabular-nums">
              {r.money ? <Money paise={r.money.still} /> : r.meals}
            </span>
          ),
        }}
        empty={<EmptyState title={`Nobody had a meal ${shown}`} />}
      />
    </section>
  );
}
