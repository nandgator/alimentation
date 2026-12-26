import { isMoneyStatement, type MealStatementDto, type StatementDto } from "@alimentation/core";
import { Link, useParams } from "wouter";
import { EmptyState, NotAvailable, PageHeader, PageSkeleton } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useRead } from "@/hooks/use-read";
import { useMonthParam } from "@/hooks/use-url-state";
import { refusalWords } from "../books/parts.tsx";
import { useWorkspace } from "../context.tsx";
import { monthShort, validMonth } from "./figures.ts";
import { StatementCard } from "./StatementCard.tsx";

function StatementPage({ personId }: { personId: string }) {
  const ws = useWorkspace();
  const [rawMonth] = useMonthParam(ws.boot.currentMonth);
  const month = validMonth(rawMonth, ws.boot.currentMonth);
  const res = useRead<(StatementDto | MealStatementDto)[]>(
    `${ws.api}/statements?months=${month}&person=${encodeURIComponent(personId)}`,
  );
  const one = (res.data ?? []).filter(isMoneyStatement).find((s) => s.personId === personId);
  const name = ws.nameOf(personId);
  return (
    // design: the header and the bill share one column of a printed page's width, so the card's edge meets the
    // button above it (T-BILL-01)
    <div className="max-w-2xl">
      <PageHeader
        title={name}
        documentTitle={`${name} · Bills · ${monthShort(month)}`}
        description={`Bill for ${monthShort(month)}`}
        actions={
          // A phone's top bar has a back arrow to the bills, so the button is only on the desktop.
          <Button
            variant="outline"
            render={<Link href={`${ws.base}/bills?month=${month}`} />}
            nativeButton={false}
            className="in-[.phone-shell]:hidden"
          >
            All bills
          </Button>
        }
      />
      {res.error ? (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{refusalWords(res.error)}</span>
            <Button type="button" variant="outline" size="sm" onClick={res.reload}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {res.loading ? (
        <PageSkeleton loading variant="form" />
      ) : one ? (
        // On a phone the page's header already names the person and the month, so the card does not say them again.
        <StatementCard
          statement={one}
          name={name}
          headingClassName="in-[.phone-shell]:hidden print:block"
        />
      ) : res.error ? null : (
        <EmptyState
          title={`No bill for ${monthShort(month)}`}
          description={`${name} was not eating in this month.`}
        />
      )}
    </div>
  );
}

/** `/w/:slug/bills/:id`: one person's bill, as its own page (a phone opens it from the list; a desktop link can too). */
export function Statement() {
  const ws = useWorkspace();
  const { id = "" } = useParams();
  if (!ws.money || ws.role !== "admin" || !ws.boot.people.some((p) => p.id === id))
    return (
      <NotAvailable title="Page not found" backTo={`${ws.base}/bills`} backLabel="All bills">
        There is no such bill, or it is not yours to see.
      </NotAvailable>
    );
  return <StatementPage personId={id} />;
}
