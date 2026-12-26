import { addDays, diffDays, type IsoDate, type LogEntryDto } from "@alimentation/core";
import { useEffect, useId, useMemo } from "react";
import { z } from "zod";
import { ApiFailure, api, postJson } from "@/api";
import { DateField, FormDialog, FormField, toast, useAppForm } from "@/components/app";
import { AppForm } from "@/components/app/form";
import { Dropdown } from "@/components/ui/dropdown";
import { Input } from "@/components/ui/input";
import { useRead } from "@/hooks/use-read";
import { plural } from "../../../format.ts";
import { useWorkspace } from "../context.tsx";
import { shortDay } from "../today/days.ts";
import { nextWorkingDay } from "./dates.ts";
import { MAX_RANGE_DAYS, planRange } from "./skipRange.ts";

/** A few days by name, more as a count: "Thu 26 Nov", "Thu 26 Nov and Fri 27 Nov", "4 days". */
const daysWords = (ds: readonly IsoDate[]) =>
  ds.length <= 2 ? ds.map(shortDay).join(" and ") : plural(ds.length, "day");

/**
 * Skipping a run of days at once (a trip, an illness): from one day to another, every day the person would eat is
 * skipped, in one batch, so all of them are written or none, with one Undo. The days that cost nothing already (a
 * holiday, the kitchen off, a day already skipped) are left out and said, as is a day too late to change.
 */
export function SkipRangeDialog({
  open,
  onOpenChange,
  from: start,
  personId: forWhom,
  onLogged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  from?: IsoDate;
  personId?: string;
  onLogged?: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const formId = useId();
  const today = boot.today as IsoDate;
  const mayPick = ws.role !== "consumer";
  const consumers = useMemo(
    () => boot.people.filter((p) => p.consumer && p.status === "ACTIVE"),
    [boot.people],
  );
  const first = start ?? nextWorkingDay(today, boot.policy.workingDays);
  const schema = useMemo(
    () =>
      z
        .object({
          personId: z.string().min(1, "Choose who it is for."),
          from: z.string().min(1, "Choose the first day."),
          to: z.string().min(1, "Choose the last day."),
          note: z.string().max(500, "Keep the note under 500 characters."),
        })
        .superRefine((v, ctx) => {
          if (!v.from || !v.to) return;
          if (v.to < v.from)
            ctx.addIssue({
              code: "custom",
              path: ["to"],
              message: "The last day is before the first.",
            });
          else if (diffDays(v.to as IsoDate, v.from as IsoDate) >= MAX_RANGE_DAYS)
            ctx.addIssue({
              code: "custom",
              path: ["to"],
              message: `Choose at most ${MAX_RANGE_DAYS} days at a time.`,
            });
        }),
    [],
  );
  const initial = {
    personId: forWhom ?? (mayPick ? "" : boot.me.personId),
    from: first,
    to: addDays(first, 4),
    note: "",
  };
  const form = useAppForm(schema, initial);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a form opened again starts afresh
  useEffect(() => {
    if (open) form.reset(initial);
  }, [open]);
  const { personId, from, to, note } = form.watch();
  const valid =
    !!from && !!to && to >= from && diffDays(to as IsoDate, from as IsoDate) < MAX_RANGE_DAYS;
  const log = useRead<LogEntryDto[]>(open && valid ? `${ws.api}/log?from=${from}&to=${to}` : null);
  // A member may change a day from today and before the cut-off (to the day; the server knows the hour). The cut-off
  // is for members' own changes, not for the kitchen's.
  const cut = boot.policy.exceptionCutoff;
  const canChange = (d: IsoDate) =>
    mayPick || (d >= today && (cut ? addDays(d, -cut.daysBefore) >= today : true));
  const plan =
    valid && personId && log.data
      ? planRange(boot, log.data, personId, from as IsoDate, to as IsoDate, canChange)
      : null;
  const who =
    personId === boot.me.personId
      ? "you"
      : (boot.people.find((p) => p.id === personId)?.name ?? "");

  const send = async () => {
    if (!plan || plan.skips.length === 0) return;
    try {
      const { ids } = await postJson<{ ids: string[] }>(`${ws.api}/log/batch`, {
        entries: plan.skips.map((s) => ({
          date: s.date,
          personId,
          allConsumers: false,
          action: "Leave",
          serviceId: s.serviceId,
          itemId: null,
          qty: null,
          note: note.trim() || null,
        })),
      });
      onOpenChange(false);
      onLogged?.();
      toast.undo(`Skipped ${daysWords(plan.days)}.`, async () => {
        for (const id of ids) await api.del(`${ws.api}/log/${id}`);
        onLogged?.();
      });
    } catch (e) {
      // One day refused refuses them all: say which, under the dates.
      const message =
        e instanceof ApiFailure ? e.message : "Could not skip those days. Nothing was changed.";
      form.setError("to", { type: "server", message });
    }
  };

  const left = plan
    ? [
        plan.already.length > 0 ? `${daysWords(plan.already)} already skipped` : null,
        plan.holiday.length > 0
          ? `${daysWords(plan.holiday)}, ${plan.holiday.length === 1 ? "a holiday" : "holidays"}`
          : null,
        plan.off.length > 0 ? `${daysWords(plan.off)} the kitchen is off` : null,
        plan.late.length > 0 ? `${daysWords(plan.late)} too late to change` : null,
      ].filter(Boolean)
    : [];

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Skip several days"
      description="Every day in between that is served is skipped; the rest are left as they are."
      formId={formId}
      submitLabel={plan && plan.days.length > 0 ? `Skip ${daysWords(plan.days)}` : "Skip"}
      busyLabel="Skipping…"
      submitting={form.formState.isSubmitting}
      submitDisabled={!ws.writable || !plan || plan.skips.length === 0}
      dirty={form.formState.isDirty}
    >
      <AppForm id={formId} form={form} onSubmit={send}>
        {mayPick ? (
          <FormField name="personId" label="Who is it for?">
            {(f) => (
              <Dropdown {...f} onChange={(e) => f.onChange(e.target.value)} className="w-full">
                <option value="">Choose a person</option>
                {consumers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Dropdown>
            )}
          </FormField>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <FormField name="from" label="From">
            {(f) => (
              <DateField
                id={f.id}
                aria-invalid={f["aria-invalid"]}
                aria-describedby={f["aria-describedby"]}
                value={f.value}
                onChange={f.onChange}
                today={today}
                presets={false}
                label="The first day"
              />
            )}
          </FormField>
          <FormField name="to" label="To">
            {(f) => (
              <DateField
                id={f.id}
                aria-invalid={f["aria-invalid"]}
                aria-describedby={f["aria-describedby"]}
                value={f.value}
                onChange={f.onChange}
                min={from || undefined}
                today={today}
                presets={false}
                label="The last day"
              />
            )}
          </FormField>
        </div>
        <div className="flex flex-col gap-1 text-sm" aria-live="polite">
          {!personId ? null : !plan ? (
            valid ? (
              <p className="text-muted-foreground">Looking at those days…</p>
            ) : null
          ) : plan.days.length === 0 ? (
            <p className="text-muted-foreground">
              There is no day in between that {who === "you" ? "you eat" : `${who} eats`} and can
              still be changed.
            </p>
          ) : (
            <p>
              Skips {daysWords(plan.days)}
              {plan.days.length > 2
                ? `, from ${shortDay(plan.days[0] as IsoDate)} to ${shortDay(plan.days.at(-1) as IsoDate)}`
                : ""}
              .
            </p>
          )}
          {left.length > 0 ? (
            <p className="text-muted-foreground">Left as they are: {left.join("; ")}.</p>
          ) : null}
        </div>
        <FormField name="note" label="Note (optional)">
          {(f) => <Input {...f} maxLength={500} autoComplete="off" placeholder="Travelling, say" />}
        </FormField>
      </AppForm>
    </FormDialog>
  );
}
