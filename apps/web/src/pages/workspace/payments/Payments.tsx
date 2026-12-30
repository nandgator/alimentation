import { type ClaimDto, LIST_MAX } from "@alimentation/core";
import { AlertCircleIcon, BanknoteIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "wouter";
import { api, postJson } from "@/api";
import {
  ConfirmAction,
  EmptyState,
  Money,
  NotAvailable,
  PageHeader,
  PageSkeleton,
  ScrollTabs,
  StatusBadge,
  toast,
} from "@/components/app";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { money, monthLong } from "@/format";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useRead } from "@/hooks/use-read";
import { useUrlState } from "@/hooks/use-url-state";
import { useWorkspace } from "../context.tsx";
import { ClaimsTable } from "./ClaimsTable.tsx";
import {
  coveredByClaims,
  dueOf,
  inTab,
  isTab,
  leftToPay,
  TABS,
  type TabValue,
  takeBackDecision,
} from "./claims.ts";
import { DecideDialog, type DecideMode } from "./DecideDialog.tsx";
import { PayDialog } from "./PayDialog.tsx";
import { cookName, PAY } from "./payWords.ts";

/** What an empty tab says: each one its own sentence. */
const EMPTY_NOTE: Record<TabValue, string> = {
  "to-confirm": "Every payment has been looked at.",
  confirmed: "Payments you confirm are listed here.",
  disputed: "Payments you mark Not received are listed here.",
  all: "Payments appear here once someone says they paid.",
};

/**
 * The page's one primary action: in the header from 768px wide (a tablet, in either shell, and a phone on its side,
 * whose height a bar would take), and on a phone held upright fixed above the bottom bar, where `data-page-action`
 * makes the page keep room for it (shell.css).
 */
function PrimaryAction({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  const wide = useMediaQuery("(min-width: 768px), (max-height: 500px)");
  const button = (
    <Button
      type="button"
      onClick={onClick}
      className={wide ? undefined : "w-full"}
      icon={<BanknoteIcon />}
    >
      {children}
    </Button>
  );
  if (wide) return button;
  return (
    <div
      data-page-action
      className="fixed inset-x-0 bottom-[var(--bottom-bar)] z-20 border-t [view-transition-name:page-action] bg-background py-2 pr-[max(--spacing(4),env(safe-area-inset-right))] pl-[max(--spacing(4),env(safe-area-inset-left))]"
    >
      {button}
    </div>
  );
}

export function Payments() {
  const ws = useWorkspace();
  if (!ws.money)
    return (
      <NotAvailable title="No payments here" backTo={ws.base} backLabel="Go to Home">
        This kitchen tracks meals only, so there are no bills or payments.
      </NotAvailable>
    );
  return <PaymentsScreen />;
}

function PaymentsScreen() {
  const ws = useWorkspace();
  const claims = useRead<ClaimDto[]>(`${ws.api}/claims`);
  const consumer = ws.role === "consumer";
  // Only the cook decides, and the admin can reverse a decision. An admin who is also the cook decides here too:
  // the server wants the cook's hat for it, which each decision request puts on.
  const decider =
    ws.role === "supplier" || (ws.role === "admin" && ws.boot.roles.includes("supplier"));
  const [tabParam, setTab] = useUrlState("tab", "to-confirm");
  const tab: TabValue = isTab(tabParam) ? tabParam : "to-confirm";

  const [paying, setPaying] = useState(false);
  const [deciding, setDeciding] = useState<{ claim: ClaimDto; mode: DecideMode } | null>(null);
  const [withdrawing, setWithdrawing] = useState<ClaimDto | null>(null);

  const list = claims.data ?? [];
  const mine = consumer ? list.filter((c) => c.consumerId === ws.boot.me.personId) : list;
  const waiting = list.filter((c) => c.status === "Pending");
  const direct = consumer && ws.boot.policy.payments === "direct";
  // Nothing is paid before there is someone fed and a price to bill them by: the button waits for both, and the
  // empty list says which is missing.
  const fed = ws.boot.people.some((p) => p.consumer);
  const unready = !fed ? "people" : !ws.boot.rateCard ? "prices" : null;
  const canPay = ws.writable && !unready && (consumer ? !direct : ws.role === "admin");

  const refresh = () => {
    claims.reload();
  };

  /** The Undo on a decision's toast: takes it back, and says if the day or the month has made that too late. */
  const undoDecision = async (id: string) => {
    try {
      await takeBackDecision(ws.api, id);
      toast.success("Taken back.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not undo that.");
    }
    refresh();
  };

  const actions = {
    confirm: (c: ClaimDto) =>
      void postJson(
        `${ws.api}/claims/${c.id}/decision`,
        { decision: "Confirmed" },
        "supplier",
      ).then(
        () => {
          refresh();
          toast.undo(`Confirmed ${money(c.amount)} from ${ws.nameOf(c.consumerId)}.`, () =>
            undoDecision(c.id),
          );
        },
        (e: Error) => toast.error(e.message),
      ),
    dispute: (claim: ClaimDto) => setDeciding({ claim, mode: "dispute" }),
    reverse: (claim: ClaimDto) => setDeciding({ claim, mode: "reverse" }),
    withdraw: (c: ClaimDto) => setWithdrawing(c),
  };

  const failed = claims.error ? (
    <Alert variant="destructive" className="mb-4">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>Payments could not be loaded</AlertTitle>
      <AlertDescription>
        {claims.data ? "What is shown may be out of date. " : ""}
        {claims.error.message}
      </AlertDescription>
      <AlertAction>
        <Button type="button" size="sm" variant="outline" onClick={claims.reload}>
          Try again
        </Button>
      </AlertAction>
    </Alert>
  ) : null;

  const dialogs = (
    <>
      {canPay ? <PayDialog open={paying} onOpenChange={setPaying} onDone={refresh} /> : null}
      <DecideDialog
        claim={deciding?.claim ?? null}
        mode={deciding?.mode ?? "dispute"}
        onClose={() => setDeciding(null)}
        onDone={refresh}
      />
      <ConfirmAction
        level="confirm"
        open={withdrawing !== null}
        onOpenChange={(o) => {
          if (!o) setWithdrawing(null);
        }}
        title="Take back what you said you paid?"
        description={
          withdrawing
            ? `${ws.nameOf(withdrawing.consumerId)}'s ${monthLong(withdrawing.forMonth)} payment of ${money(withdrawing.amount)} is removed. It was never confirmed, so no bill changes.`
            : undefined
        }
        confirmLabel="Take back"
        cancelLabel="Keep it"
        onConfirm={async () => {
          if (!withdrawing) return;
          await api.del(`${ws.api}/claims/${withdrawing.id}`);
          toast.success("Taken back.");
          setWithdrawing(null);
          refresh();
        }}
      />
    </>
  );

  if (consumer) {
    const owing = dueOf(ws.boot.statements, ws.boot.me.personId);
    const due = owing ? leftToPay(owing) : 0;
    const covered = owing ? coveredByClaims(owing) : false;
    return (
      <>
        <PageHeader
          title="Pay"
          description={`What you still have to pay, and the payments you told ${cookName(ws.boot)} about. You pay ${cookName(ws.boot)} directly; the app only keeps the record.`}
          actions={
            canPay && !covered ? (
              <PrimaryAction onClick={() => setPaying(true)}>I paid</PrimaryAction>
            ) : null
          }
        />
        {failed}
        <Card className="mb-6">
          <CardContent className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {/* The heading says what is owed; a badge only for what it does not say: who it waits for. */}
              {covered ? (
                <StatusBadge status="pending" label={PAY.waitingFor(cookName(ws.boot))} />
              ) : null}
              {due > 0 && owing?.projected ? <StatusBadge status="projected" /> : null}
              <span className="text-sm text-muted-foreground">
                {monthLong(ws.boot.currentMonth)} and earlier
              </span>
            </div>
            <p className="text-3xl font-[650] tabular-nums">
              {covered && owing ? (
                <>
                  You said you paid <Money paise={owing.claimed} />
                </>
              ) : due > 0 ? (
                <>
                  {PAY.stillToPay} <Money paise={due} />
                </>
              ) : due < 0 ? (
                <>
                  {PAY.paidAhead} <Money paise={-due} />
                </>
              ) : (
                "You're all paid up"
              )}
            </p>
            {covered ? (
              <p className="text-sm text-muted-foreground">
                {PAY.waitingFor(cookName(ws.boot))} to confirm it.
              </p>
            ) : null}
            {owing && owing.claimed > 0 && !covered ? (
              <p className="text-sm text-muted-foreground">
                You also said you paid <Money paise={owing.claimed} />, waiting for{" "}
                {cookName(ws.boot)} to confirm it.
              </p>
            ) : null}
            {direct ? (
              <p className="text-sm text-muted-foreground">
                This kitchen records payments directly. Ask the cook when you have paid.
              </p>
            ) : null}
          </CardContent>
        </Card>
        <h2 className="mb-2 text-lg font-semibold">Your payments</h2>
        <PageSkeleton loading={claims.loading} variant="table">
          {claims.error && !claims.data ? null : (
            <ClaimsTable
              claims={mine}
              actions={actions}
              showPerson={false}
              canDecide={false}
              empty={
                <EmptyState
                  title="No payments yet"
                  description={`When you pay the cook, record it here. It shows as pending until ${ws.boot.roles.includes("supplier") ? "you confirm it as the cook" : "the cook confirms it"}.`}
                  action={
                    canPay ? (
                      <Button type="button" onClick={() => setPaying(true)}>
                        I paid
                      </Button>
                    ) : undefined
                  }
                />
              }
            />
          )}
        </PageSkeleton>
        {dialogs}
      </>
    );
  }

  // The admin and the cook: one list, in tabs, one row per claim.
  return (
    <Tabs value={tab} onValueChange={(v) => setTab(String(v), { push: false })}>
      <PageHeader
        title="Payments"
        description={
          decider
            ? "Confirm what people say they paid, or dispute it with a reason. They pay the cook directly; the app only keeps the record."
            : "What people have paid the cook. They pay the cook directly; the app only keeps the record."
        }
        actions={
          canPay ? (
            <PrimaryAction onClick={() => setPaying(true)}>Record a payment</PrimaryAction>
          ) : null
        }
        tabs={
          <ScrollTabs value={tab} aria-label="Payments">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
                {t.value === "to-confirm" && waiting.length > 0 ? (
                  <Badge variant="secondary">
                    {waiting.length}
                    <span className="sr-only"> waiting</span>
                  </Badge>
                ) : null}
              </TabsTrigger>
            ))}
          </ScrollTabs>
        }
      />
      {failed}
      {claims.data && claims.data.length >= LIST_MAX ? (
        <p className="mb-3 text-sm text-muted-foreground">
          The newest {LIST_MAX} payments are listed, and every one still waiting. Older ones still
          count in the bills.
        </p>
      ) : null}
      {!decider && waiting.length > 0 && tab === "to-confirm" ? (
        <p className="text-sm text-muted-foreground">Only the cook confirms a payment.</p>
      ) : null}
      {TABS.map((t) => (
        <TabsContent key={t.value} value={t.value} className="flex flex-col gap-3">
          <PageSkeleton loading={claims.loading} variant="table">
            {claims.error && !claims.data ? null : (
              <ClaimsTable
                claims={list.filter((c) => inTab(t.value, c))}
                actions={actions}
                showPerson
                canDecide={decider}
                empty={
                  <EmptyState
                    title={
                      t.value === "to-confirm"
                        ? "Nothing waiting"
                        : t.value === "all"
                          ? "No payments yet"
                          : `No ${t.label.toLowerCase()} payments`
                    }
                    description={
                      unready === "people"
                        ? "There is nothing to pay until the kitchen feeds someone. Add the people you feed under People, and bills and payments start here."
                        : unready === "prices"
                          ? "There is nothing to pay until the kitchen has prices. Add them under Prices, and bills and payments start here."
                          : EMPTY_NOTE[t.value]
                    }
                    action={
                      unready && ws.role === "admin" ? (
                        <Button
                          nativeButton={false}
                          render={
                            <Link
                              href={`${ws.base}/${unready === "people" ? "people" : "setup/prices"}`}
                            />
                          }
                        >
                          {unready === "people" ? "Go to People" : "Go to Prices"}
                        </Button>
                      ) : undefined
                    }
                  />
                }
              />
            )}
          </PageSkeleton>
        </TabsContent>
      ))}
      {dialogs}
    </Tabs>
  );
}
