import { formatQty, type StatementDto } from "@alimentation/core";
import { PrinterIcon, Share2Icon } from "lucide-react";
import type { ReactNode } from "react";
import { Money, StatusBadge, toast } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { itemName } from "../../../catalogue.ts";
import { balance as balanceText, money, plural } from "../../../format.ts";
import { useWorkspace } from "../context.tsx";
import { leftToPay } from "../payments/claims.ts";
import { cookName, PAY } from "../payments/payWords.ts";
import { billRows, dueOf, monthShort, rateOf, statusFor } from "./figures.ts";

/**
 * The page of a printed document: a card with a header, a body and a row of actions that is not printed. The
 * bill uses it, and so does the wipe receipt (`/r/:id`), so the two look like one family on paper.
 */
export function StatementFrame({
  title,
  subtitle,
  note,
  headingClassName,
  badge,
  actions,
  children,
  className,
}: {
  title: string;
  subtitle?: ReactNode;
  /** A line under the title that stays when the title is hidden: what kind of figures these are. */
  note?: ReactNode;
  /** For the title and subtitle: a page whose own header already says them hides them here on a phone. */
  headingClassName?: string;
  badge?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("gap-0 print:shadow-none print:ring-0", className)}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b px-4 pb-4">
        <div className="min-w-0">
          <div className={headingClassName}>
            <h2 className="text-lg font-semibold">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p> : null}
          </div>
          {note ? <p className="mt-0.5 text-sm text-muted-foreground">{note}</p> : null}
        </div>
        {badge}
      </header>
      <div className="px-4 py-4">{children}</div>
      {actions ? (
        <footer className="flex flex-wrap items-center gap-2 border-t px-4 pt-4 print:hidden">
          {actions}
        </footer>
      ) : null}
    </Card>
  );
}

/** What can be said of a bill in a message: who, which month, and the three figures. */
function summary(s: StatementDto, name: string): string {
  const due = leftToPay({ due: dueOf(s), claimed: s.claimedPending + s.earlierClaimed });
  return `${name}, ${monthShort(s.month)}: billed ${money(s.billed)}, paid ${money(s.paid)}, ${
    due > 0 ? `${money(due)} due` : due < 0 ? balanceText(-due).toLowerCase() : "nothing due"
  }.`;
}

async function share(s: StatementDto, name: string) {
  const text = summary(s, name);
  try {
    if (typeof navigator.share === "function") {
      await navigator.share({ title: `Bill for ${monthShort(s.month)}`, text });
      return;
    }
    await navigator.clipboard.writeText(text);
    toast.success("Copied. Paste it into a message.");
  } catch (e) {
    // Closing the share sheet is not a failure.
    if (e instanceof DOMException && e.name === "AbortError") return;
    toast.error("Could not share this. Try Print instead.");
  }
}

/** The two buttons under a bill. Not printed. */
export function StatementActions({
  statement: s,
  name,
}: {
  statement: StatementDto;
  name: string;
}) {
  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => void share(s, name)}
        icon={<Share2Icon />}
      >
        Share receipt
      </Button>
      <Button type="button" variant="outline" onClick={() => window.print()} icon={<PrinterIcon />}>
        Print
      </Button>
    </>
  );
}

/** How a bill's status is drawn beside its name: a forecast is labelled inside the bill itself. */
export function StatementBadges({ statement: s }: { statement: StatementDto }) {
  const { boot } = useWorkspace();
  const status = statusFor(s, boot.currentMonth, cookName(boot));
  return (
    <div className="flex flex-wrap items-center gap-2">
      {s.basis === "Projected" ? <StatusBadge status="projected" /> : null}
      {status && status.status !== "projected" ? (
        <StatusBadge status={status.status} label={status.label} />
      ) : null}
    </div>
  );
}

/**
 * The body of a bill, in the order a person checks it (DAT-12): the lines as item, how many, rate and amount,
 * then the subtotal, what was paid and the balance due, in bold.
 */
export function StatementBody({ statement: s, name }: { statement: StatementDto; name: string }) {
  const { boot } = useWorkspace();
  // What the person has said they paid, this month and earlier, waits for the cook: it is not owed while it waits,
  // so it is taken off the balance on a line of its own.
  const owed = dueOf(s);
  const claimed = s.claimedPending + s.earlierClaimed;
  const due = leftToPay({ due: owed, claimed });
  const rows = billRows(boot, s.lines);
  const waiting = s.unpriced.map((id) => itemName(boot, id));
  const extra: { key: string; label: string; qty: number | null; amount: number }[] = [
    ...(s.leaveAmount !== 0
      ? [{ key: "leave", label: "Leave charge", qty: s.counts.leave, amount: s.leaveAmount }]
      : []),
    ...(s.feeAmount !== 0
      ? [{ key: "fee", label: "Monthly fee", qty: null, amount: s.feeAmount }]
      : []),
    ...(s.changedAfterClose !== 0
      ? [
          {
            key: "after-close",
            label: "Left out: changed after the month closed",
            qty: null,
            amount: -s.changedAfterClose,
          },
        ]
      : []),
  ];
  return (
    <>
      <p className="mb-3 text-sm text-muted-foreground">
        {plural(s.counts.meals, "meal")}, {plural(s.counts.leave, "leave day")}
      </p>
      {waiting.length > 0 ? (
        <Alert className="mb-4">
          <AlertDescription>
            Waiting for prices: {waiting.join(", ")}. This bill is partial until they are priced,
            and the month cannot be closed.
          </AlertDescription>
        </Alert>
      ) : null}
      {s.changedAfterClose !== 0 ? (
        <Alert className="mb-4">
          <AlertDescription>
            This month was closed, and entries changed afterwards by{" "}
            {money(Math.abs(s.changedAfterClose))}. The bill stays as it was closed.
          </AlertDescription>
        </Alert>
      ) : null}
      <Table>
        <TableCaption className="sr-only">
          {name}: bill for {monthShort(s.month)}
        </TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Rate</TableHead>
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((l) => {
            const rate = l.rated && !l.child ? rateOf(l.qty, l.amount) : null;
            return (
              <TableRow key={l.key}>
                <TableCell
                  className={l.child ? "whitespace-normal pl-6 text-muted-foreground" : undefined}
                >
                  {l.label}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {l.child && l.qty !== 0
                    ? l.qty > 0
                      ? `+${formatQty(l.qty)}`
                      : `-${formatQty(-l.qty)}`
                    : l.child
                      ? ""
                      : formatQty(l.qty)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {rate ? (
                    <span title={rate.exact ? undefined : "Average: the price changed this month"}>
                      {rate.exact ? "" : "~"}
                      <Money paise={rate.paise} />
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right">
                  <Money paise={l.amount} />
                </TableCell>
              </TableRow>
            );
          })}
          {extra.map((e) => (
            <TableRow key={e.key}>
              <TableCell className="whitespace-normal">{e.label}</TableCell>
              <TableCell className="text-right tabular-nums">{e.qty ?? ""}</TableCell>
              <TableCell />
              <TableCell className="text-right">
                <Money paise={e.amount} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableHead colSpan={3} className="font-normal">
              Subtotal
            </TableHead>
            <TableCell className="text-right">
              <Money paise={s.billed} />
            </TableCell>
          </TableRow>
          <TableRow>
            <TableHead colSpan={3} className="font-normal">
              {PAY.paid}
            </TableHead>
            <TableCell className="text-right">
              <Money paise={-s.paid} />
            </TableCell>
          </TableRow>
          {s.earlierUnpaid !== 0 ? (
            <TableRow>
              <TableHead colSpan={3} className="font-normal">
                {s.earlierUnpaid > 0
                  ? `${PAY.stillToPay} from earlier months`
                  : `${PAY.paidAhead} in earlier months`}
              </TableHead>
              <TableCell className="text-right">
                <Money paise={s.earlierUnpaid} />
              </TableCell>
            </TableRow>
          ) : null}
          {claimed > 0 && owed > 0 ? (
            <TableRow>
              <TableHead colSpan={3} className="font-normal whitespace-normal">
                Claimed, waiting for {cookName(boot)}
              </TableHead>
              <TableCell className="text-right">
                <Money paise={-Math.min(owed, claimed)} />
              </TableCell>
            </TableRow>
          ) : null}
          <TableRow className="border-t-2 text-base">
            <TableHead colSpan={3} className="text-base font-semibold">
              {due < 0 ? PAY.paidAhead : PAY.stillToPay}
            </TableHead>
            <TableCell className="text-right text-base font-semibold">
              <Money paise={Math.abs(due)} />
            </TableCell>
          </TableRow>
          {claimed > 0 && owed > 0 ? (
            <TableRow>
              <TableCell colSpan={4} className="whitespace-normal text-sm text-muted-foreground">
                If {cookName(boot)} has not received a payment, it is owed again.
              </TableCell>
            </TableRow>
          ) : null}
        </TableFooter>
      </Table>
    </>
  );
}

/** One person's bill as a page of its own: who and which month, the badges, the body and the actions. */
export function StatementCard({
  statement: s,
  name,
  className,
  headingClassName,
}: {
  statement: StatementDto;
  /** Whose bill it is. */
  name: string;
  className?: string;
  /** For the name and month at the top of the card (see `StatementFrame`). */
  headingClassName?: string;
}) {
  const projected = s.basis === "Projected";
  return (
    <StatementFrame
      className={className}
      title={name}
      subtitle={`Bill for ${monthShort(s.month)}`}
      note={projected ? "Figures to date plus the rest of the month as planned." : undefined}
      headingClassName={headingClassName}
      badge={<StatementBadges statement={s} />}
      actions={<StatementActions statement={s} name={name} />}
    >
      <StatementBody statement={s} name={name} />
    </StatementFrame>
  );
}
