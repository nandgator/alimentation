import type { IsoDate, ResolvedLine, ResolvedPlate } from "@alimentation/core";
import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { itemName, type Words } from "@/catalogue";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  appliedLine,
  changesFrom,
  editableLines,
  fixedLines,
  type PlateRule,
  ruleNote,
  type SheetActor,
  type SlotChangeBody,
  type SlotEdits,
  SOURCE_WORD,
  submitLabel,
  toggleVariant,
  variantChips,
  variantOn,
} from "@/plates";
import { CountInput } from "./CountInput";
import { DateField } from "./DateField";
import { Money } from "./Money";

/** Most swaps shown as buttons; more than this becomes a native select, which is easier to reach on a phone. */
const BUTTONS_UP_TO = 4;

/**
 * One person's plate for one service and day, and the editor behind every change to it: Plate on Today, a regular
 * change on People, a member's own change on Home, and the embedded body of the log dialog. It lists only the slots a
 * person can do something with (a fixed dish is named in one line, never a row), a swap control per slot (buttons, or a
 * select past four), a portion where one is allowed (0 reads "None"), and the source of each choice. Variant chips
 * ("Non veg") apply every swap that carries the label in one tap. The footer follows the kitchen's rule: Save, "Ask
 * the cook", or no button for a member whose cook records the change.
 *
 * It holds nothing: the caller keeps `edits` and `scope`, and `onSubmit` gets the changes to write (`changesFrom`).
 */
export function PlateSheet({
  plate,
  words,
  edits,
  onEdits,
  scope,
  onScope,
  scopes = ["day", "standing"],
  from,
  onFrom,
  until,
  onUntil,
  today,
  rule,
  actor,
  total,
  busy = false,
  onSubmit,
  onAddOption,
  children,
}: {
  plate: ResolvedPlate;
  words: Words;
  edits: SlotEdits;
  onEdits: (next: SlotEdits) => void;
  scope: "day" | "standing";
  onScope: (next: "day" | "standing") => void;
  /** Which scopes the sheet offers: People's regular change has only "standing". */
  scopes?: readonly ("day" | "standing")[];
  from: IsoDate;
  onFrom: (next: IsoDate) => void;
  until: IsoDate | null;
  onUntil: (next: IsoDate | null) => void;
  today: IsoDate;
  rule: PlateRule;
  actor: SheetActor;
  /** Money kitchens: what the plate costs with the edits and without ("Today: ₹146 (usually ₹100)"). */
  total?: (edits: SlotEdits) => { now: number; usual: number } | null;
  busy?: boolean;
  onSubmit: (changes: SlotChangeBody[], scope: "day" | "standing") => void;
  /** The admin's "Add another option…" for a slot; absent for everyone else. */
  onAddOption?: (slotId: string) => void;
  /** Extra rows after the slots, such as "Serve a special" or the regular changes already in force. */
  children?: ReactNode;
}) {
  const label = submitLabel(rule, actor);
  const note = ruleNote(rule, actor);
  const rows = editableLines(plate);
  const fixed = fixedLines(plate);
  const chips = variantChips(plate.version);
  const changes = changesFrom(plate, edits);
  const sum = total?.(edits) ?? null;
  const dish = (id: string) => itemName(words, id);

  const setEdit = (slotId: string, patch: { swapTo?: string; qty?: number }) =>
    onEdits({ ...edits, [slotId]: { ...edits[slotId], ...patch } });

  const swapControl = (l: ResolvedLine) => {
    const choices = [l.slotId, ...l.swaps];
    const current = appliedLine(l, edits[l.slotId]).dishId;
    if (choices.length > BUTTONS_UP_TO + 1)
      return (
        <NativeSelect
          aria-label={`${dish(l.slotId)} instead of`}
          value={current}
          onChange={(e) => setEdit(l.slotId, { swapTo: e.target.value })}
        >
          {choices.map((c) => (
            <NativeSelectOption key={c} value={c}>
              {dish(c)}
              {c === l.slotId ? " (usual)" : ""}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      );
    return (
      <ToggleGroup
        variant="outline"
        className="flex-wrap"
        aria-label={`${dish(l.slotId)} instead of`}
        value={[current]}
        onValueChange={(v) => {
          const next = v[0];
          if (next) setEdit(l.slotId, { swapTo: next });
        }}
      >
        {choices.map((c) => (
          <ToggleGroupItem key={c} value={c}>
            {dish(c)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    );
  };

  return (
    <div className="flex flex-col gap-4" data-slot="plate-sheet">
      {scopes.length > 1 ? (
        <ToggleGroup
          variant="outline"
          aria-label="How long the change lasts"
          value={[scope]}
          onValueChange={(v) => {
            const next = v[0];
            if (next === "day" || next === "standing") onScope(next);
          }}
        >
          <ToggleGroupItem value="day">Just this day</ToggleGroupItem>
          <ToggleGroupItem value="standing">Every day from…</ToggleGroupItem>
        </ToggleGroup>
      ) : null}
      {scope === "standing" ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label>From</Label>
            <DateField value={from} onChange={onFrom} min={today} today={today} label="From" />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Until (optional)</Label>
            <div className="flex items-center gap-2">
              <DateField
                value={until ?? ""}
                onChange={(v) => onUntil(v === "" ? null : v)}
                min={from}
                today={today}
                label="Until"
                presets={false}
                placeholder="No end"
              />
              {until ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => onUntil(null)}>
                  No end
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {chips.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick choices">
          {chips.map((c) => (
            <Button
              key={c.label}
              type="button"
              size="sm"
              variant={variantOn(c, edits) ? "default" : "outline"}
              aria-pressed={variantOn(c, edits)}
              onClick={() => onEdits(toggleVariant(edits, c))}
            >
              {c.label}
            </Button>
          ))}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing on this plate can be changed.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((l) => {
            const applied = appliedLine(l, edits[l.slotId]);
            return (
              <li key={l.slotId} className="flex flex-col gap-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{dish(l.slotId)}</span>
                  <Badge variant="outline">
                    {SOURCE_WORD[plate.special && l.source === "menu" ? "special" : l.source]}
                  </Badge>
                </div>
                {l.swaps.length > 0 ? swapControl(l) : null}
                {l.portion ? (
                  <div className="flex items-center gap-2">
                    <Label htmlFor={`portion-${l.slotId}`}>How much</Label>
                    <CountInput
                      id={`portion-${l.slotId}`}
                      className="w-20"
                      value={String(applied.qty)}
                      onChange={(v) =>
                        setEdit(l.slotId, { qty: Math.min(l.maxQty, Number(v) || 0) })
                      }
                    />
                    <span className="text-sm text-muted-foreground">
                      {applied.qty === 0 ? "None" : `of ${l.maxQty} at most`}
                    </span>
                  </div>
                ) : null}
                {onAddOption && l.swaps.length > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-ml-2 self-start"
                    onClick={() => onAddOption(l.slotId)}
                  >
                    <PlusIcon /> Add another option…
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {fixed.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Also on the plate, as it is: {fixed.map((l) => dish(l.dishId)).join(", ")}.
        </p>
      ) : null}

      {children}

      {sum ? (
        <p className="text-sm" aria-live="polite">
          {scope === "day" ? "Today" : "That day"}: <Money paise={sum.now} />
          {sum.now !== sum.usual ? (
            <span className="text-muted-foreground">
              {" "}
              (usually <Money paise={sum.usual} />)
            </span>
          ) : null}
        </p>
      ) : null}
      {note ? (
        <Alert>
          <AlertDescription>{note}</AlertDescription>
        </Alert>
      ) : null}
      {label ? (
        <Button
          type="button"
          disabled={busy || changes.length === 0}
          onClick={() => onSubmit(changes, scope)}
        >
          {busy ? "Saving…" : label}
        </Button>
      ) : null}
    </div>
  );
}
