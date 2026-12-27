import {
  DEFAULT_POLICY,
  type Month,
  monthEnd,
  must,
  type PolicyVersion,
  type PolicyView,
  rulesInForce,
} from "@alimentation/core";
import { useMemo, useState } from "react";
import { z } from "zod";
import { postJson } from "@/api";
import { CountInput, FormField, toast, useAppForm } from "@/components/app";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldContent, FieldDescription, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useRead } from "@/hooks/use-read";
import { date } from "../../../../format.ts";
import { useWorkspace } from "../../context.tsx";
import {
  ABOUT_DATE,
  aboutDate,
  CheckRow,
  FormModal,
  GroupField,
  LoadError,
  Section,
  Segmented,
  WeekdayToggles,
} from "../parts.tsx";
import { RegionSection } from "../RegionSection.tsx";
import {
  billingStarts,
  LEAVE_BASIS,
  monthUntouched,
  PLATE_WHO,
  type RulesFields,
  ruleCards,
  rulesDoc,
  rulesFields,
  rulesProblems,
} from "../rulesForm.ts";

const rulesSchema = (money: boolean) =>
  z
    .object({
      from: z.string(),
      workingDays: z.array(z.number()),
      holidays: z.enum(["confirmed", "all"]),
      leavePct: z.string(),
      leaveBasis: z.enum(["menu", "usual", "cheapest"]),
      feeDays: z.string(),
      payments: z.enum(["claim_confirm", "direct"]),
      close: z.enum(["off", "manual", "auto"]),
      closeDays: z.string(),
      afterClose: z.enum(["flag", "block"]),
      backdating: z.enum(["none", "current_month", "unrestricted"]),
      cutoffDays: z.string(),
      cutoffTime: z.string(),
      plateWho: z.enum(["staff", "request", "direct"]),
      leadHours: z.string(),
      cookEdits: z.boolean(),
    })
    .superRefine((v, ctx) => {
      for (const p of rulesProblems(v as RulesFields, money))
        ctx.addIssue({ code: "custom", path: [p.path], message: p.message });
    });

/**
 * The rules that apply from a date (FRM-12, FRM-19): short choices are toggle groups, the working days are seven
 * equal chips, and "Applies from" is first. A kitchen without money is not shown or asked the money rules.
 */
function RulesForm({
  current,
  versions,
  onClose,
  onDone,
}: {
  current: PolicyView;
  versions: readonly { effectiveFrom: string; billingFrom: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const money = ws.money;
  const schema = useMemo(() => rulesSchema(money), [money]);
  // The version saved today is the one a save today replaces, so it does not hold a month.
  const starts = billingStarts(
    versions.filter((x) => x.effectiveFrom !== ws.boot.today),
    ws.boot.currentMonth as Month,
    monthUntouched(ws.boot.statements),
  );
  const form = useAppForm(schema, rulesFields(current, starts.start));
  const months = [
    { value: starts.next, label: `Next month, ${date(starts.next)}` },
    ...(starts.thisMonth
      ? [{ value: starts.thisMonth, label: `This month, ${date(starts.thisMonth)}` }]
      : []),
  ];
  // The month the form starts on comes first.
  if (months[0]?.value !== starts.start) months.reverse();
  const v = form.watch();
  const set = <K extends keyof RulesFields>(key: K, value: RulesFields[K]) =>
    form.setValue(key, value as never, {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
  const dayError = form.formState.errors.workingDays?.message as string | undefined;
  return (
    <FormModal
      form={form}
      title="Change the rules"
      size="sheet"
      description={`Most rules apply from today. The ones that change what a ${money ? "bill" : "month's count"} adds up to (meal days, holidays${money ? ", leave charge, monthly fee" : ""} and the exceptions time) apply from the first of a month, so a month is never ${money ? "billed" : "counted"} under two sets of rules. Earlier months keep the rules they were ${money ? "billed" : "counted"} under.`}
      submitLabel="Save rules"
      busyLabel="Saving…"
      onClose={onClose}
      serverFields={{ [ABOUT_DATE]: "from" }}
      focusTitle
      onSubmit={async (values) => {
        try {
          await postJson(`${ws.api}/policies`, {
            billingFrom: values.from,
            doc: rulesDoc(values as RulesFields, current, money),
          });
        } catch (e) {
          throw aboutDate(e);
        }
        toast.success(
          `Rules saved. Those that change a ${money ? "bill" : "count"} start on ${date(values.from)}.`,
        );
        onDone();
      }}
    >
      <GroupField
        label="Meal days, holidays and exceptions time start"
        description={
          starts.thisMonth
            ? `${money ? "Leave charge and monthly fee too. " : ""}Everything else starts today.`
            : `${money ? "Leave charge and monthly fee too. " : ""}This month already has rules that start on its first, so these start next month. Everything else starts today.`
        }
        error={form.formState.errors.from?.message as string | undefined}
      >
        {(labelId) =>
          starts.thisMonth ? (
            <Segmented
              labelledBy={labelId}
              value={v.from}
              onChange={(x) => set("from", x)}
              options={months}
            />
          ) : (
            <p className="text-sm font-medium">{date(starts.next)}</p>
          )
        }
      </GroupField>

      <GroupField label="Meals are served on" error={dayError}>
        {(labelId) => (
          <WeekdayToggles
            value={v.workingDays}
            onChange={(days) => set("workingDays", days)}
            weekStart={ws.boot.workspace.locale.weekStart}
            labelledBy={labelId}
          />
        )}
      </GroupField>

      <GroupField label="Holidays that cancel a meal">
        {(labelId) => (
          <Segmented
            labelledBy={labelId}
            value={v.holidays}
            onChange={(x) => set("holidays", x)}
            options={[
              { value: "confirmed", label: "Only confirmed holidays" },
              { value: "all", label: "All listed holidays" },
            ]}
          />
        )}
      </GroupField>

      {money ? (
        <>
          <FormField
            name="leavePct"
            label="Charge on a leave day"
            description="The share of the day's meal price. 0 for nothing."
          >
            {(f) => (
              <InputGroup>
                <InputGroupInput
                  {...f}
                  inputMode="decimal"
                  autoComplete="off"
                  className="tabular-nums"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText aria-hidden="true">%</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
            )}
          </FormField>
          <GroupField
            label="A leave day is charged on"
            description={LEAVE_BASIS[v.leaveBasis].hint}
          >
            {(labelId) => (
              <Segmented
                labelledBy={labelId}
                value={v.leaveBasis}
                onChange={(x) => set("leaveBasis", x)}
                options={(["usual", "cheapest", "menu"] as const).map((k) => ({
                  value: k,
                  label: LEAVE_BASIS[k].label,
                }))}
              />
            )}
          </GroupField>
          <FormField
            name="feeDays"
            label="Monthly fee applies from"
            description="Days with a meal needed in the month. 0 means no monthly fee."
          >
            {(f) => <CountInput {...f} maxLength={2} />}
          </FormField>
          <GroupField label="Payments">
            {(labelId) => (
              <Segmented
                labelledBy={labelId}
                value={v.payments}
                onChange={(x) => set("payments", x)}
                options={[
                  { value: "claim_confirm", label: "Consumers say they paid, the cook confirms" },
                  { value: "direct", label: "Recorded directly" },
                ]}
              />
            )}
          </GroupField>
        </>
      ) : null}

      <GroupField
        label="Month end"
        description={
          ws.money
            ? "The window for everyone to catch up. After it, meals and leave freeze; payments carry on."
            : "The window for everyone to catch up. After it, meals and leave freeze."
        }
      >
        {(labelId) => (
          <Segmented
            labelledBy={labelId}
            value={v.close}
            onChange={(x) => set("close", x)}
            options={[
              { value: "off", label: "Never closed" },
              { value: "manual", label: "Closed by an admin" },
              { value: "auto", label: "Closes by itself" },
            ]}
          />
        )}
      </GroupField>
      {v.close === "auto" ? (
        <FormField name="closeDays" label="Days after month end">
          {(f) => <CountInput {...f} maxLength={2} />}
        </FormField>
      ) : null}
      {v.close !== "off" ? (
        <GroupField label="Entries after close">
          {(labelId) => (
            <Segmented
              labelledBy={labelId}
              value={v.afterClose}
              onChange={(x) => set("afterClose", x)}
              options={[
                { value: "flag", label: "Allowed, and flagged" },
                { value: "block", label: "Not allowed" },
              ]}
            />
          )}
        </GroupField>
      ) : null}

      {money ? (
        <GroupField label="Prices may start">
          {(labelId) => (
            <Segmented
              labelledBy={labelId}
              value={v.backdating}
              onChange={(x) => set("backdating", x)}
              options={[
                { value: "none", label: "Only from today" },
                { value: "current_month", label: "From the start of this month" },
                { value: "unrestricted", label: "Any date" },
              ]}
            />
          )}
        </GroupField>
      ) : null}

      <GroupField
        label="Who can change a plate"
        description="A swap or a smaller portion of a dish."
      >
        {(labelId) => (
          <RadioGroup
            aria-labelledby={labelId}
            value={v.plateWho}
            onValueChange={(x) => set("plateWho", x as RulesFields["plateWho"])}
          >
            {(Object.keys(PLATE_WHO) as RulesFields["plateWho"][]).map((k) => (
              <label
                key={k}
                htmlFor={`who-${k}`}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border p-2.5 has-data-checked:border-primary/40 has-data-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <RadioGroupItem id={`who-${k}`} value={k} />
                <FieldContent>
                  <FieldTitle>{PLATE_WHO[k].title}</FieldTitle>
                  <FieldDescription>{PLATE_WHO[k].hint}</FieldDescription>
                </FieldContent>
              </label>
            ))}
          </RadioGroup>
        )}
      </GroupField>
      <CheckRow
        checked={v.cookEdits}
        onChange={(on) => set("cookEdits", on)}
        title="The cook can add dishes and swap options"
        description="From Today. Prices stay with an admin."
      />
      <FormField
        name="leadHours"
        label="Specials are due, hours before"
        description="A special made later lets everyone skip it free. Empty follows the exceptions time below, or 24 hours."
      >
        {(f) => <CountInput {...f} maxLength={3} />}
      </FormField>

      <FormField
        name="cutoffDays"
        label="Exceptions due, days before"
        description="Empty means any time. Anything added after its day is always marked late."
      >
        {(f) => <CountInput {...f} maxLength={1} />}
      </FormField>
      {v.cutoffDays.trim() !== "" ? (
        <FormField name="cutoffTime" label="By this time">
          {(f) => <Input {...f} type="time" />}
        </FormField>
      ) : null}
    </FormModal>
  );
}

/** The rules each month follows. A kitchen that does not track money is not shown the money rules. */
export function RulesTab() {
  const ws = useWorkspace();
  const pols = useRead<{ effectiveFrom: string; billingFrom: string; doc: PolicyView }[]>(
    `${ws.api}/policies`,
  );
  const [open, setOpen] = useState(false);
  const newest = pols.data?.length ? must(pols.data[pols.data.length - 1]) : null;
  // What a change starts from is the newest version. What is in force is its operational rules and the billing
  // rules of the month's version: they differ while a change to the billing rules waits for its month.
  const next = newest?.doc ?? ws.boot.policy ?? DEFAULT_POLICY;
  const inForce = pols.data
    ? (rulesInForce(pols.data as unknown as PolicyVersion[], ws.boot.today) as PolicyView)
    : (ws.boot.policy ?? DEFAULT_POLICY);
  const waiting =
    newest && newest.billingFrom > monthEnd(ws.boot.currentMonth as Month)
      ? newest.billingFrom
      : null;
  return (
    <div className="flex flex-col gap-4">
      <LoadError error={pols.error} onRetry={pols.reload} />
      <Section
        title="Rules"
        description={
          newest
            ? `Last changed ${date(newest.effectiveFrom)}. A change applies from the day you save it${ws.money ? ", except meal days, holidays, leave charge, monthly fee and exceptions time, which start with a month" : ", except meal days, holidays and exceptions time, which start with a month"}.${waiting ? ` The new ones start on ${date(waiting)}.` : ""}`
            : "A change applies from the day you save it, except the rules that change a bill, which start with a month."
        }
        actions={
          <Button type="button" disabled={!ws.writable} onClick={() => setOpen(true)}>
            Change the rules
          </Button>
        }
      >
        <div className="grid gap-3 md:grid-cols-2">
          {ruleCards(inForce, ws.money).map((c) => (
            <Card key={c.id}>
              <CardHeader>
                <CardTitle>{c.title}</CardTitle>
                <CardDescription>{c.description}</CardDescription>
              </CardHeader>
              <CardContent className="font-medium">{c.value}</CardContent>
            </Card>
          ))}
        </div>
      </Section>
      <RegionSection />
      {open ? (
        <RulesForm
          current={next}
          versions={pols.data ?? []}
          onClose={() => setOpen(false)}
          onDone={() => {
            pols.reload();
          }}
        />
      ) : null}
    </div>
  );
}
