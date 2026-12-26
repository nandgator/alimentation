import { addDays, type IsoDate } from "@alimentation/core";
import { useId, useState } from "react";
import { ApiFailure, api } from "@/api";
import { FormDialog, SpecialFields, toast } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { itemName } from "../../../catalogue.ts";
import { dayMonth, plural, weekday } from "../../../format.ts";
import {
  type NewItemDraft,
  newSpecialDraft,
  PLATE_ROUTES,
  type SpecialDraft,
  servesSomething,
  specialBody,
  specialIssues,
} from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";

/** Whether a refusal says that people's changes for the day would be orphaned by the special. */
const orphans = (e: unknown): string | null => {
  if (!(e instanceof ApiFailure)) return null;
  const hit = (e.issues as { code?: string; message: string }[]).find(
    (i) => i.code === "SPECIAL_ORPHANS_LOG",
  );
  return hit ? hit.message : null;
};

/**
 * The state of one special being made, and what saving it does: one set of fields for every way in (the Today header,
 * a person's plate, the log dialog), so a special is made in one place and never needs fixing in another. Saving
 * sends `POST /specials` (with `join` for the people to sign up, an opt-in special only), says what happened, and
 * offers Undo; when it would orphan people's own changes for the day it asks first and sends again with `force`.
 */
export function useSpecialForm({
  date,
  serviceId,
  join,
  onSaved,
}: {
  date: IsoDate;
  serviceId: string;
  /** People to sign up as it is made ("serve this to just a few people"). */
  join?: readonly string[];
  onSaved: () => void;
}) {
  const ws = useWorkspace();
  const [draft, setDraft] = useState<SpecialDraft>(() => newSpecialDraft(addDays(date, 28)));
  const [newItems, setNewItems] = useState<NewItemDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const problems = specialIssues(draft, date, ws.boot.catalogue);

  const reset = () => {
    setDraft(newSpecialDraft(addDays(date, 28)));
    setNewItems([]);
    setError(null);
    setClearing(null);
  };

  const save = async (force = false): Promise<boolean> => {
    if (problems.length > 0) {
      setError(problems[0] ?? null);
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      const body = specialBody(draft, {
        serviceId,
        date,
        withMoney: ws.money,
        ...(join ? { join } : {}),
        newItems,
      });
      const { data } = await api.post<{
        ids: string[];
        skipped?: { date: string }[];
      }>(`${ws.api}${PLATE_ROUTES.specials}`, {
        ...body,
        force,
        skipInvalid: draft.repeat === "weekly",
      });
      const lead = draft.mealId ?? draft.parts.find((x) => x.use !== "offered")?.itemId ?? null;
      const meal = newItems.find((n) => n.ref === lead)?.name ?? itemName(ws.boot, lead);
      const skipped = data?.skipped?.length ?? 0;
      toast.undo(
        `${meal} is on for ${weekday(date)} ${dayMonth(date)}${
          (data?.ids.length ?? 1) > 1 ? ` and ${plural(data.ids.length - 1, "more day")}` : ""
        }${skipped > 0 ? `. Left out ${plural(skipped, "day")} the kitchen does not serve` : ""}.`,
        () => {
          void (async () => {
            try {
              for (const id of data?.ids ?? [])
                await api.del(`${ws.api}${PLATE_ROUTES.special(id)}?force=1`);
              onSaved();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not undo that.");
            }
          })();
        },
      );
      reset();
      onSaved();
      return true;
    } catch (e) {
      const o = orphans(e);
      if (o && !force) setClearing(o);
      else setError(e instanceof Error ? e.message : "That did not work. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return {
    draft,
    setDraft,
    newItems,
    setNewItems,
    error,
    clearing,
    dismissClearing: () => setClearing(null),
    busy,
    problems,
    save,
    reset,
  };
}

/** The question asked when a special would clear people's own changes for the day. */
export function ClearingAlert({
  message,
  busy,
  onClear,
  onCancel,
}: {
  message: string;
  busy: boolean;
  onClear: () => void;
  onCancel: () => void;
}) {
  return (
    <Alert>
      <AlertDescription className="flex flex-col gap-2">
        <span>{message} Clear their changes and serve the special?</span>
        <span className="flex gap-2">
          <Button type="button" size="sm" disabled={busy} onClick={onClear}>
            Clear and serve
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Keep their changes
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  );
}

/** Today's special, from the Today header: a dialog over the day, with the date and the meal already known. */
export function SpecialDialog({
  open,
  onOpenChange,
  date,
  serviceId,
  usualMeal,
  people,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date: IsoDate;
  serviceId: string;
  /** The meal the menu serves that day. */
  usualMeal: string;
  /** How many people the service has that day. */
  people: number;
  onSaved: () => void;
}) {
  const ws = useWorkspace();
  const formId = useId();
  const f = useSpecialForm({
    date,
    serviceId,
    onSaved: () => {
      onSaved();
    },
  });
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add a special"
      description={`${weekday(date, "long")} ${dayMonth(date)}. Serve something that is not on the menu.`}
      formId={formId}
      submitLabel="Add the special"
      busyLabel="Adding…"
      submitting={f.busy}
      submitDisabled={!ws.writable || !servesSomething(f.draft)}
      dirty={f.draft.mealId !== null || f.draft.parts.length > 0 || f.newItems.length > 0}
      onDiscard={f.reset}
    >
      <form
        id={formId}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void f.save().then((ok) => ok && onOpenChange(false));
        }}
      >
        <SpecialFields
          value={f.draft}
          onChange={f.setDraft}
          date={date}
          today={ws.boot.today as IsoDate}
          catalogue={ws.boot.catalogue}
          newItems={f.newItems}
          onNewItems={f.setNewItems}
          usualMeal={usualMeal}
          people={people}
          withMoney={ws.money}
        />
        {f.clearing ? (
          <ClearingAlert
            message={f.clearing}
            busy={f.busy}
            onClear={() => void f.save(true).then((ok) => ok && onOpenChange(false))}
            onCancel={f.dismissClearing}
          />
        ) : null}
        {f.error ? (
          <Alert variant="destructive">
            <AlertDescription>{f.error}</AlertDescription>
          </Alert>
        ) : null}
      </form>
    </FormDialog>
  );
}
