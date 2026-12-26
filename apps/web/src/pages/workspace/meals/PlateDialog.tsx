import type { ChoiceData, IsoDate, LogEntryDto } from "@alimentation/core";
import { SparklesIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { ApiFailure, api } from "@/api";
import { FormDialog, PlateSheet, SpecialFields, toast } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { itemName, serviceName, severalServices } from "../../../catalogue.ts";
import { dayMonth, weekday } from "../../../format.ts";
import {
  changesFrom,
  PLATE_ROUTES,
  type PlateRule,
  plateCost,
  requestBodies,
  type SheetActor,
  type SlotChangeBody,
  type SlotEdits,
  servesSomething,
  standingBodies,
  submitLabel,
} from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";
import { AddOptionDialog } from "./AddOptionDialog.tsx";
import { dayWrites, type Eater, plateChangeSummary, platesOf, servedCount } from "./dayPlate.ts";
import { ClearingAlert, useSpecialForm } from "./SpecialForm.tsx";

const sameBody = (e: LogEntryDto) => ({
  date: e.date,
  personId: e.personId,
  allConsumers: e.allConsumers,
  action: e.action,
  serviceId: e.serviceId,
  itemId: e.itemId,
  swapTo: e.swapTo,
  qty: e.qty,
  specialId: e.specialId,
  note: e.note,
});

/** Who the sheet is for, as the screen holds them. */
export interface PlatePerson extends Eater {
  name: string;
}

/**
 * One person's plate for one day, in a dialog: the change a cook or the admin records, the change a member makes to
 * their own, or the ask a member sends when the kitchen's rule is that the cook decides. It is `PlateSheet` with the
 * kitchen's rule applied (`plateChanges.who`): Save, "Ask the cook", or only a note for a member whose cook records
 * changes. A change is for this day, or every day from a date, as the sheet's toggle says. Staff may also serve a
 * special from here ("Something not on the plate?"), signing this person up, so a plate that lacks what the person
 * wants never sends anyone to another page.
 */
export function PlateDialog({
  open,
  onOpenChange,
  data,
  person,
  date,
  serviceId,
  header,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The kitchen's food and the day's entries; null while they arrive. */
  data: ChoiceData | null;
  /** Who it is for; null while the form is still asking (see `header`). */
  person: PlatePerson | null;
  date: IsoDate;
  /** The service whose plate it is; left out, the person's first. */
  serviceId?: string;
  /** Fields above the sheet, for a form that asks who and which day first. */
  header?: ReactNode;
  onChanged: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const formId = useId();
  const rule: PlateRule = boot.policy.plateChanges?.who ?? "direct";
  const actor: SheetActor =
    ws.role === "consumer" ? "member" : ws.role === "supplier" ? "cook" : "admin";
  const today = boot.today as IsoDate;
  const plates = useMemo(
    () => (data && person ? platesOf(data, person, date) : []),
    [data, person, date],
  );
  const [chosen, setChosen] = useState<string | undefined>(serviceId);
  const here = plates.find((p) => p.serviceId === (chosen ?? plates[0]?.serviceId)) ?? plates[0];
  const [edits, setEdits] = useState<SlotEdits>({});
  const [scope, setScope] = useState<"day" | "standing">("day");
  const [from, setFrom] = useState<IsoDate>(date);
  const [until, setUntil] = useState<IsoDate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [special, setSpecial] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh sheet each time it opens
  useEffect(() => {
    if (!open) return;
    setEdits({});
    setScope("day");
    setFrom(date);
    setUntil(null);
    setError(null);
    setSpecial(false);
    setChosen(serviceId);
  }, [open, person?.id, date]);

  const sv = here?.serviceId ?? "";
  const consumers = useMemo(
    () => boot.people.filter((p) => p.consumer && p.status === "ACTIVE"),
    [boot.people],
  );
  const sf = useSpecialForm({
    date,
    serviceId: sv,
    ...(person ? { join: [person.id] } : {}),
    onSaved: () => {
      onChanged();
      onOpenChange(false);
    },
  });
  const changes = here ? changesFrom(here.plate, edits) : [];
  const label = submitLabel(rule, actor);
  const several = severalServices(boot, date);

  const send = async (list: SlotChangeBody[], how: "day" | "standing") => {
    if (!here || !person || !data || list.length === 0) return;
    setBusy(true);
    setError(null);
    const own = actor === "member";
    const logPath = `${ws.api}/log`;
    try {
      if (own && rule === "request") {
        for (const b of requestBodies(
          how,
          how === "day" || several ? sv : null,
          how === "day" ? date : from,
          until,
          list,
        ))
          await api.post(`${ws.api}${PLATE_ROUTES.requests}`, b);
        toast.success(
          `Asked the cook: ${plateChangeSummary(boot, list)}. You will see their answer here.`,
        );
      } else if (how === "day") {
        const w = dayWrites(
          person.id,
          sv,
          date,
          list,
          data.log.filter((e) => e.personId === person.id) as LogEntryDto[],
        );
        const removed: LogEntryDto[] = [];
        try {
          for (const e of w.remove) {
            await api.del(`${logPath}/${e.id}`);
            removed.push(e);
          }
          const ids: string[] = [];
          if (own)
            for (const b of w.add) ids.push((await api.post<{ id: string }>(logPath, b)).data.id);
          else if (w.add.length > 0)
            ids.push(
              ...(await api.post<{ ids: string[] }>(`${logPath}/batch`, { entries: w.add })).data
                .ids,
            );
          toast.undo(
            `${own ? "Plate" : `${person.name}'s plate`} changed for ${weekday(date)} ${dayMonth(date)}.`,
            () => {
              void (async () => {
                try {
                  for (const id of ids) await api.del(`${logPath}/${id}`);
                  for (const r of w.remove) await api.post(logPath, sameBody(r));
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Could not undo that.");
                }
                onChanged();
              })();
            },
          );
        } catch (e) {
          for (const r of removed) await api.post(logPath, sameBody(r)).catch(() => undefined);
          throw e;
        }
      } else {
        const ids: string[] = [];
        for (const b of standingBodies(person.id, several ? sv : null, from, until, list))
          ids.push(
            (await api.post<{ id: string }>(`${ws.api}${PLATE_ROUTES.standing}`, b)).data.id,
          );
        toast.undo(
          `${own ? "Your plate" : `${person.name}'s plate`} changes every day from ${weekday(from)} ${dayMonth(from)}.`,
          () => {
            void (async () => {
              try {
                for (const id of ids) await api.del(`${ws.api}${PLATE_ROUTES.standingOne(id)}`);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Could not undo that.");
              }
              onChanged();
            })();
          },
        );
      }
      onChanged();
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof ApiFailure || e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  };

  const staff = actor !== "member";
  const name = person?.name ?? "";
  const usual = here ? itemName(boot, here.plate.menuMealId) : "";
  const title = actor === "member" ? "Change your plate" : "Change a plate";

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={`${person && actor !== "member" ? `${person.name} · ` : ""}${weekday(date, "long")} ${dayMonth(date)}${several && here ? ` · ${serviceName(boot, sv)}` : ""}`}
        formId={formId}
        submitLabel={label ?? "Close"}
        busyLabel={rule === "request" && actor === "member" ? "Asking…" : "Saving…"}
        submitting={busy}
        submitDisabled={label === null ? false : changes.length === 0 || !ws.writable}
        dirty={Object.keys(edits).length > 0}
        onDiscard={() => setEdits({})}
      >
        {/* The sheet has a button of its own at the foot; the dialog's footer is the one used here. */}
        <form
          id={formId}
          className="flex flex-col gap-4 [&_[data-slot=plate-sheet]>button:last-child]:hidden"
          onSubmit={(e) => {
            e.preventDefault();
            if (label === null) onOpenChange(false);
            else void send(changes, scope);
          }}
        >
          {plates.length > 1 ? (
            <ToggleGroup
              variant="outline"
              aria-label="Meal"
              value={[sv]}
              onValueChange={(v: string[]) => {
                if (v[0]) {
                  setChosen(v[0]);
                  setEdits({});
                }
              }}
            >
              {plates.map((p) => (
                <ToggleGroupItem key={p.serviceId} value={p.serviceId}>
                  {serviceName(boot, p.serviceId)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : null}
          {header}
          {!person || !data ? null : !here ? (
            <Alert>
              <AlertDescription>
                {actor === "member" ? "You are" : `${name} is`} not served that day.
              </AlertDescription>
            </Alert>
          ) : (
            <PlateSheet
              plate={here.plate}
              words={boot}
              edits={edits}
              onEdits={setEdits}
              scope={scope}
              onScope={setScope}
              from={from}
              onFrom={setFrom}
              until={until}
              onUntil={setUntil}
              today={today}
              rule={rule}
              actor={actor}
              busy={busy}
              total={
                ws.money ? (e) => plateCost(here.plate, e, boot.rateCard, here.usual) : undefined
              }
              onAddOption={actor === "admin" && ws.writable ? setAdding : undefined}
              onSubmit={(c, how) => void send(c, how)}
            >
              {staff && ws.writable ? (
                <Collapsible open={special} onOpenChange={setSpecial}>
                  <CollapsibleTrigger
                    render={<Button type="button" variant="ghost" size="sm" className="-ml-2" />}
                  >
                    <SparklesIcon aria-hidden="true" data-icon="inline-start" />
                    Something not on the plate? Serve a special
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="flex flex-col gap-4 pt-3">
                      <p className="text-sm text-muted-foreground">
                        An opt-in special signs up {name} and stays open for others to join.
                      </p>
                      <SpecialFields
                        value={sf.draft}
                        onChange={sf.setDraft}
                        date={date}
                        today={today}
                        catalogue={boot.catalogue}
                        newItems={sf.newItems}
                        onNewItems={sf.setNewItems}
                        usualMeal={usual}
                        people={data ? servedCount(data, consumers, date, sv) : 0}
                        withMoney={ws.money}
                      />
                      {sf.clearing ? (
                        <ClearingAlert
                          message={sf.clearing}
                          busy={sf.busy}
                          onClear={() => void sf.save(true)}
                          onCancel={sf.dismissClearing}
                        />
                      ) : null}
                      {sf.error ? (
                        <Alert variant="destructive">
                          <AlertDescription>{sf.error}</AlertDescription>
                        </Alert>
                      ) : null}
                      <Button
                        type="button"
                        disabled={sf.busy || !servesSomething(sf.draft)}
                        onClick={() => void sf.save()}
                      >
                        Serve it
                      </Button>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              ) : null}
            </PlateSheet>
          )}
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </form>
      </FormDialog>
      {adding && here ? (
        <AddOptionDialog
          plate={here.plate}
          slotId={adding}
          onClose={() => setAdding(null)}
          onDone={() => {
            setAdding(null);
            onChanged();
          }}
        />
      ) : null}
    </>
  );
}
