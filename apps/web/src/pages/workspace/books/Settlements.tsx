import { LIST_MAX, SETTLEMENT_TYPES, type SettlementDto } from "@alimentation/core";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { z } from "zod";
import { postJson } from "@/api";
import {
  AppForm,
  type DataColumn,
  DataTable,
  EmptyState,
  FormDialog,
  FormField,
  Money,
  MoneyInput,
  PageHeader,
  PageSkeleton,
  toast,
  useAppForm,
} from "@/components/app";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import { Input } from "@/components/ui/input";
import { currencyCode, date, money, month as monthLabel, toMinor } from "@/format";
import { useRead } from "@/hooks/use-read";
import { useWorkspace } from "../context.tsx";
import { LoadProblem } from "./parts.tsx";

const schema = z
  .object({
    consumerId: z.string().min(1, "Choose who it is for"),
    forMonth: z.string().min(1, "Choose the month"),
    type: z.enum(SETTLEMENT_TYPES),
    amount: z.string(),
    note: z.string().max(500, "Keep the note under 500 characters"),
  })
  .superRefine((v, ctx) => {
    if (v.type !== "Query" && toMinor(v.amount) === null)
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message: `Enter the amount in ${currencyCode()}, like 3200 or 12.50`,
      });
  });

const TYPE_HELP: Record<(typeof SETTLEMENT_TYPES)[number], string> = {
  Payment: "A payment taken outside the app.",
  Query: "A payment you are questioning. It has no amount.",
  "Query Resolved": "Closes a query, with the amount that was agreed.",
};

/** Record a settlement: one entry, added and never changed. */
function RecordSettlement({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const consumers = ws.boot.people.filter((p) => p.consumer);
  const form = useAppForm(schema, {
    // Nobody is chosen yet: a correction cannot be changed, so Record pressed without looking must not book one.
    consumerId: "",
    forMonth: ws.boot.currentMonth as string,
    type: "Payment" as (typeof SETTLEMENT_TYPES)[number],
    amount: "",
    note: "",
  });
  const type = form.watch("type");
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record a correction"
      description="Payments taken outside the app, queries raised and queries resolved. They are added, never changed."
      formId="settlement-form"
      submitLabel="Record"
      busyLabel="Recording…"
      submitting={form.formState.isSubmitting}
      submitDisabled={!ws.writable}
      dirty={form.formState.isDirty}
      onDiscard={() => form.reset()}
    >
      <AppForm
        id="settlement-form"
        form={form}
        onSubmit={async (v) => {
          await postJson(`${ws.api}/settlements`, {
            consumerId: v.consumerId,
            forMonth: v.forMonth,
            type: v.type,
            amount: v.type === "Query" ? null : toMinor(v.amount),
            note: v.note.trim() || null,
          });
          toast.success("Correction recorded.");
          form.reset();
          onOpenChange(false);
          onDone();
        }}
      >
        <FormField name="consumerId" label="Who" required>
          {(f) => (
            <Dropdown {...f} className="w-full">
              <option value="">Choose a person</option>
              {consumers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Dropdown>
          )}
        </FormField>
        <FormField name="forMonth" label="Month" required>
          {(f) => (
            <Dropdown {...f} className="w-full">
              {[...ws.boot.months].reverse().map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </Dropdown>
          )}
        </FormField>
        <FormField name="type" label="Type" description={TYPE_HELP[type]} required>
          {(f) => (
            <Dropdown {...f} className="w-full">
              {SETTLEMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Dropdown>
          )}
        </FormField>
        {type !== "Query" ? (
          <FormField name="amount" label="Amount" required>
            {(f) => <MoneyInput {...f} />}
          </FormField>
        ) : null}
        <FormField name="note" label="Note (optional)">
          {(f) => <Input {...f} maxLength={500} autoComplete="off" />}
        </FormField>
      </AppForm>
    </FormDialog>
  );
}

export function Settlements() {
  const ws = useWorkspace();
  const list = useRead<SettlementDto[]>(`${ws.api}/settlements`);
  const [open, setOpen] = useState(false);
  const hasConsumers = ws.boot.people.some((p) => p.consumer);
  const record = (
    <Button
      type="button"
      disabled={!ws.writable || !hasConsumers}
      onClick={() => setOpen(true)}
      icon={<PlusIcon />}
    >
      Record a correction
    </Button>
  );
  const columns: DataColumn<SettlementDto>[] = [
    {
      id: "date",
      header: "Date",
      cell: (s) => date(s.date),
      sort: (s) => s.date,
    },
    {
      id: "who",
      header: "Who",
      cell: (s) => <span className="font-medium">{ws.nameOf(s.consumerId)}</span>,
      sort: (s) => ws.nameOf(s.consumerId),
      search: (s) => ws.nameOf(s.consumerId),
    },
    {
      id: "month",
      header: "Month",
      cell: (s) => monthLabel(s.forMonth),
      sort: (s) => s.forMonth,
      facet: { label: "Month", value: (s) => monthLabel(s.forMonth) },
    },
    {
      id: "type",
      header: "Type",
      cell: (s) => s.type,
      facet: { label: "Type", value: (s) => s.type },
    },
    {
      id: "amount",
      header: "Amount",
      align: "end",
      cell: (s) => (s.amount === null ? null : <Money paise={s.amount} fraction />),
      sort: (s) => s.amount,
    },
    {
      id: "note",
      header: "Note",
      cell: (s) => s.note ?? "",
      search: (s) => s.note,
      className: "max-w-64 whitespace-normal",
    },
  ];
  return (
    <>
      <PageHeader
        title="Corrections"
        description="A correction is an entry you make on a member's bill for money the app did not see, such as cash handed over, or to raise or close a query. A payment a member claims in the app is a payment, and the cook confirms it. Use a correction only when there is no claim to confirm. Added, never changed."
        // The one button stays in the header, with corrections or without.
        actions={ws.boot.rateCard ? record : undefined}
      />
      <LoadProblem error={list.error} onRetry={list.reload} />
      {list.data && list.data.length >= LIST_MAX ? (
        <p className="mb-3 text-sm text-muted-foreground">
          The newest {LIST_MAX} corrections are listed. Older ones still count in the bills.
        </p>
      ) : null}
      <PageSkeleton loading={list.loading} variant="table">
        <DataTable<SettlementDto>
          data={list.data ?? []}
          columns={columns}
          getRowId={(s) => s.id}
          caption="Corrections"
          noun={{ one: "record", other: "records" }}
          searchLabel="Search corrections"
          initialSort={{ id: "date", desc: true }}
          empty={
            <EmptyState
              title="No corrections yet"
              description={
                ws.boot.rateCard
                  ? "Payments taken outside the app and queries raised about a payment are recorded here. Choose the button above to add one."
                  : "There is nothing to correct until the kitchen has prices. Add them under Prices first."
              }
              action={
                ws.boot.rateCard ? undefined : (
                  <Button nativeButton={false} render={<Link href={`${ws.base}/setup/prices`} />}>
                    Go to Prices
                  </Button>
                )
              }
            />
          }
          mobile={{
            title: (s) => ws.nameOf(s.consumerId),
            description: (s) =>
              `${s.type} · ${monthLabel(s.forMonth)} · ${date(s.date)}${s.note ? ` · ${s.note}` : ""}`,
            figure: (s) => (s.amount === null ? null : money(s.amount)),
          }}
        />
      </PageSkeleton>
      <RecordSettlement open={open} onOpenChange={setOpen} onDone={list.reload} />
    </>
  );
}
