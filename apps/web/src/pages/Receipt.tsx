import { CheckIcon, CopyIcon, PrinterIcon, XIcon } from "lucide-react";
import { Link, useParams } from "wouter";
import { NotAvailable, PageHeader, PageSkeleton, toast } from "@/components/app";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { sentence } from "../words.ts";
import { OutsideLayout } from "./outside/Layout.tsx";
import { LoadProblem } from "./outside/parts.tsx";
import { StatementFrame } from "./workspace/bills/StatementCard.tsx";
import { useApi } from "./workspace/bills/useApi.ts";

interface Receipt {
  workspaceId: string;
  requestedAt: string;
  completedAt: string;
  digest: string;
  manifest: {
    placement: string;
    rowsRemoved: Record<string, number> | null;
    checks: Record<string, boolean>;
    accountsRemoved: number;
    oldCopiesRemoved: number;
    resumedAfterInterruption: boolean;
    remains: string[];
  };
}

const CHECKS: Record<string, string> = {
  keysDestroyed: "Keys destroyed",
  databaseGone: "Database removed",
  directoryEntryGone: "Directory entry gone",
  controlRecordsGone: "Memberships, invitations and usage gone",
};
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** One line of the receipt: what it is, and its value. */
function Line({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words text-sm sm:col-span-2">{children}</dd>
    </div>
  );
}

/** "audit_log" is "Audit log": the table's name, said as a thing. */
const label = (table: string) => sentence(table.replace(/_/g, " "));

/** What was counted on the way out: the tables that had rows, and the empty ones folded under a toggle. */
function Counts({ rows }: { rows: Record<string, number> }) {
  const all = Object.entries(rows);
  const some = all.filter(([, n]) => n > 0);
  const none = all.filter(([, n]) => n === 0);
  return (
    <Line term="Removed (counted, never read)">
      <table className="w-full max-w-sm text-sm">
        <tbody>
          {some.map(([k, n]) => (
            <tr key={k}>
              <th scope="row" className="py-0.5 pr-4 text-left font-normal">
                {label(k)}
              </th>
              <td className="py-0.5 text-right tabular-nums">{n}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {some.length === 0 ? <span>Nothing had been recorded.</span> : null}
      {none.length > 0 ? (
        <Collapsible className="mt-2 print:hidden">
          <CollapsibleTrigger render={<button type="button" />} className="text-sm underline">
            {none.length} with nothing in them
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p className="pt-1 text-muted-foreground">{none.map(([k]) => label(k)).join(", ")}</p>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </Line>
  );
}

/**
 * `/r/:id`: the receipt a kitchen's wipe leaves, as a printable page. It is the same card as a bill's statement,
 * so the two read as one family on paper. It names no one.
 */
export function ReceiptPage() {
  const { id = "" } = useParams();
  const r = useApi<Receipt>(`/api/receipts/${encodeURIComponent(id)}`);
  const data = r.data;
  if (r.error?.status === 404 && !data)
    return (
      <OutsideLayout width="max-w-xl">
        <NotAvailable title="Receipt not found" backTo="/" backLabel="Home">
          There is no receipt with that address. Check the link, or ask whoever sent it.
        </NotAvailable>
      </OutsideLayout>
    );
  return (
    <OutsideLayout width="max-w-2xl">
      <PageHeader
        title="Wipe receipt"
        description="What was removed, and what was checked. It names no one: keep this link, since nothing else of the kitchen remains."
        actions={
          <Button
            type="button"
            variant="outline"
            render={<Link href="/app" />}
            nativeButton={false}
          >
            Your kitchens
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        <PageSkeleton loading={r.loading} variant="form" />
        <LoadProblem error={r.error} onRetry={r.reload} title="The receipt could not be read" />
        {data ? (
          <StatementFrame
            title="Kitchen removed"
            subtitle={`Requested ${when(data.requestedAt)} · completed ${when(data.completedAt)}${
              data.manifest.resumedAfterInterruption ? " (finished after an interruption)" : ""
            }`}
            actions={
              <Button type="button" variant="outline" onClick={() => window.print()}>
                <PrinterIcon aria-hidden="true" data-icon="inline-start" />
                Print
              </Button>
            }
          >
            <dl className="divide-y">
              <Line term="Checked">
                <ul className="flex flex-col gap-1">
                  {Object.entries(data.manifest.checks).map(([k, ok]) => (
                    <li key={k} className="flex items-center gap-2">
                      {ok ? (
                        <CheckIcon className="size-4 text-success-foreground" aria-hidden="true" />
                      ) : (
                        <XIcon className="size-4 text-destructive" aria-hidden="true" />
                      )}
                      <span>
                        {CHECKS[k] ?? k}
                        <span className="sr-only">{ok ? ": passed" : ": failed"}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </Line>
              {data.manifest.rowsRemoved ? <Counts rows={data.manifest.rowsRemoved} /> : null}
              <Line term="What remains">
                <ul className="list-disc pl-5">
                  {data.manifest.remains.map((x) => (
                    <li key={x}>{sentence(x)}.</li>
                  ))}
                </ul>
              </Line>
              <Line term="Receipt number">
                <span className="flex flex-wrap items-center gap-2">
                  <code className="break-all font-mono text-xs">{id}</code>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="print:hidden"
                    onClick={() =>
                      void navigator.clipboard?.writeText(id).then(() => toast.success("Copied."))
                    }
                  >
                    <CopyIcon aria-hidden="true" data-icon="inline-start" />
                    Copy
                  </Button>
                </span>
              </Line>
              <Line term="Digest">
                <code className="break-all font-mono text-xs">{data.digest}</code>
              </Line>
            </dl>
            <p className="pt-3 text-sm font-medium">Names no one.</p>
          </StatementFrame>
        ) : null}
      </div>
    </OutsideLayout>
  );
}
