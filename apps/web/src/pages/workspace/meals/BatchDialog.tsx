import type { ChoiceData, IsoDate, LogEntryDto } from "@alimentation/core";
import { formatQty, logChoices, parseQty, QTY_MAX, QTY_SCALE } from "@alimentation/core";
import { useEffect, useId, useMemo, useState } from "react";
import { ApiFailure, api } from "@/api";
import { FormDialog, PlateSheet, QtyInput, toast } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dropdown } from "@/components/ui/dropdown";
import { Label } from "@/components/ui/label";
import { itemName, serviceName, severalServices, takesParts } from "../../../catalogue.ts";
import { dayMonth, plural, weekday } from "../../../format.ts";
import { intentOptions } from "../../../logForm.ts";
import {
  changesFrom,
  PLATE_ROUTES,
  type PlateLogBody,
  plateCost,
  type SlotEdits,
} from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";
import { batchRefusals, batchWrites, plateChangeSummary, sharedPlate } from "./dayPlate.ts";

export type BatchKind = "plate" | "extra" | "join";

const COPY: Record<BatchKind, { title: string; submit: string; busy: string }> = {
  plate: { title: "Change the plate", submit: "Change", busy: "Changing…" },
  extra: { title: "Add an extra", submit: "Add", busy: "Adding…" },
  join: { title: "Sign up to a special", submit: "Sign up", busy: "Signing up…" },
};

/**
 * One change for several people at once, from the selected rows on Today: the same plate change, the same extra, or a
 * sign-up to the same special. It writes one entry per person in a single batch, so it all goes or none of it does,
 * and when the server refuses it says for whom ("Ravi: Rice is fixed on his plate"). Undo takes the whole batch back.
 */
export function BatchDialog({
  kind,
  open,
  onOpenChange,
  data,
  date,
  serviceId,
  people,
  onDone,
}: {
  kind: BatchKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: ChoiceData;
  date: IsoDate;
  serviceId: string;
  /** The people selected: only those who are eating and can have it. */
  people: { id: string; name: string; activeFrom: IsoDate | null; activeTo: IsoDate | null }[];
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const formId = useId();
  const today = boot.today as IsoDate;
  const [edits, setEdits] = useState<SlotEdits>({});
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("1");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const copy = COPY[kind];
  const plate = useMemo(() => sharedPlate(data, date, serviceId), [data, date, serviceId]);

  // What every one of them can have: the choices they have in common.
  const options = useMemo(() => {
    const per = people.map((p) =>
      intentOptions(logChoices(data, p, date), kind === "extra" ? "extra" : "join"),
    );
    const first = per[0]?.items[serviceId] ?? [];
    return first.filter((i) =>
      per.every((o) => o.items[serviceId]?.some((x) => x.itemId === i.itemId)),
    );
  }, [data, date, kind, people, serviceId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh form each time it opens
  useEffect(() => {
    if (!open) return;
    setEdits({});
    setQty("1");
    setProblems([]);
    setItemId(options[0]?.itemId ?? "");
  }, [open]);
  useEffect(() => {
    if (kind !== "plate" && !options.some((o) => o.itemId === itemId))
      setItemId(options[0]?.itemId ?? "");
  }, [kind, options, itemId]);

  const ids = people.map((p) => p.id);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? ws.nameOf(id);
  const changes = plate ? changesFrom(plate, edits) : [];
  const max = options.find((o) => o.itemId === itemId)?.maxQty ?? QTY_MAX;
  const howMany = parseQty(qty);
  const ready =
    kind === "plate"
      ? changes.length > 0
      : itemId !== "" && (kind === "join" || (howMany !== null && howMany >= 1 && howMany <= max));
  const where = severalServices(boot, date) ? ` · ${serviceName(boot, serviceId)}` : "";

  const send = async () => {
    setBusy(true);
    setProblems([]);
    let removed: LogEntryDto[] = [];
    try {
      let add: PlateLogBody[] | Record<string, unknown>[];
      if (kind === "plate") {
        const w = batchWrites(ids, serviceId, date, changes, data.log as LogEntryDto[]);
        removed = [];
        for (const e of w.remove) {
          await api.del(`${ws.api}/log/${e.id}`);
          removed.push(e);
        }
        add = w.add;
      } else {
        add = ids.map((personId) => ({
          date,
          personId,
          allConsumers: false,
          action: kind === "extra" ? "Extra" : "Join",
          serviceId,
          itemId: kind === "extra" ? itemId : null,
          specialId: kind === "join" ? itemId : null,
          qty: kind === "extra" ? howMany : null,
          note: null,
        }));
      }
      let made: string[] = [];
      if (add.length > 0)
        made = (
          await api.post<{ ids: string[] }>(`${ws.api}${PLATE_ROUTES.batch}`, { entries: add })
        ).data.ids;
      const summary =
        kind === "plate"
          ? plateChangeSummary(boot, changes)
          : kind === "extra"
            ? `${formatQty(howMany ?? QTY_SCALE)} ${itemName(boot, itemId)}`
            : itemName(boot, options.find((o) => o.itemId === itemId)?.mealId ?? itemId);
      const gone = removed;
      toast.undo(
        `${plural(ids.length, "person", "people")}: ${summary}, ${weekday(date)} ${dayMonth(date)}${where}.`,
        () => {
          void (async () => {
            try {
              for (const id of made) await api.del(`${ws.api}/log/${id}`);
              for (const r of gone)
                await api.post(`${ws.api}/log`, {
                  date: r.date,
                  personId: r.personId,
                  allConsumers: false,
                  action: r.action,
                  serviceId: r.serviceId,
                  itemId: r.itemId,
                  swapTo: r.swapTo,
                  qty: r.qty,
                  specialId: r.specialId,
                  note: r.note,
                });
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not undo that.");
            }
            onDone();
          })();
        },
      );
      onDone();
      onOpenChange(false);
    } catch (e) {
      // Put back what was taken away before the batch was refused, so a refusal changes nothing.
      for (const r of removed)
        await api
          .post(`${ws.api}/log`, {
            date: r.date,
            personId: r.personId,
            allConsumers: false,
            action: r.action,
            serviceId: r.serviceId,
            itemId: r.itemId,
            swapTo: r.swapTo,
            qty: r.qty,
            specialId: r.specialId,
            note: r.note,
          })
          .catch(() => undefined);
      const per = e instanceof ApiFailure ? (e.extra as { entries?: unknown }).entries : undefined;
      const entries = ids.map((personId) => ({ personId }));
      const named = batchRefusals(entries, per, nameOf);
      setProblems(
        named.length > 0
          ? named
          : [e instanceof Error ? e.message : "That did not work. Try again."],
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      description={`${plural(ids.length, "person", "people")} · ${weekday(date, "long")} ${dayMonth(date)}${where}`}
      formId={formId}
      submitLabel={copy.submit}
      busyLabel={copy.busy}
      submitting={busy}
      submitDisabled={!ready || !ws.writable}
      dirty={Object.keys(edits).length > 0}
      onDiscard={() => setEdits({})}
    >
      <form
        id={formId}
        className="flex flex-col gap-4 [&_[data-slot=plate-sheet]>button:last-child]:hidden"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        {kind === "plate" ? (
          plate ? (
            <PlateSheet
              plate={plate}
              words={boot}
              edits={edits}
              onEdits={setEdits}
              scope="day"
              onScope={() => undefined}
              scopes={["day"]}
              from={date}
              onFrom={() => undefined}
              until={null}
              onUntil={() => undefined}
              today={today}
              rule="direct"
              actor="cook"
              busy={busy}
              total={ws.money ? (e) => plateCost(plate, e, boot.rateCard) : undefined}
              onSubmit={() => void send()}
            />
          ) : (
            <Alert>
              <AlertDescription>Nothing is served in this meal that day.</AlertDescription>
            </Alert>
          )
        ) : options.length === 0 ? (
          <Alert>
            <AlertDescription>
              {kind === "join"
                ? "No special is open to all of them. Someone selected is skipping, or has no special to join."
                : "No extra is on offer to all of them."}
            </AlertDescription>
          </Alert>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <Label htmlFor="batch-item">
                {kind === "join" ? "Which special?" : "What do they want?"}
              </Label>
              <Dropdown
                id="batch-item"
                value={itemId}
                onChange={(e) => setItemId(e.target.value)}
                className="w-full"
              >
                {options.map((o) => (
                  <option key={o.itemId} value={o.itemId}>
                    {itemName(boot, o.mealId ?? o.itemId)}
                  </option>
                ))}
              </Dropdown>
            </div>
            {kind === "extra" ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="batch-qty">How many each?</Label>
                <QtyInput
                  id="batch-qty"
                  value={qty}
                  onChange={setQty}
                  parts={takesParts(boot, itemId)}
                  max={max}
                  className="w-28"
                />
                <p className="text-sm text-muted-foreground">Up to {formatQty(max)}.</p>
              </div>
            ) : null}
          </>
        )}
        {problems.length > 0 ? (
          <Alert variant="destructive">
            <AlertDescription>
              <ul className="list-inside list-disc">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}
      </form>
    </FormDialog>
  );
}
