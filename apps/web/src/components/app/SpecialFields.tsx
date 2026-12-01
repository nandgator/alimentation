import type { CatalogueItem, IsoDate, SpecialMode } from "@alimentation/core";
import { useMemo } from "react";
import { liveOn } from "@/catalogue";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { weekday } from "@/format";
import { type NewItemDraft, newItem, type SpecialDraft, specialConsequence } from "@/plates";
import { type ComboOption, CreatableCombobox } from "./CreatableCombobox";
import { DateField } from "./DateField";
import { InlineCreate } from "./InlineCreate";
import { MoneyInput } from "./MoneyInput";

/**
 * A special: the meal (made on the way if it is new: one flat row for its name and unit), how it is served with the
 * consequence in words and the live count, a price (kitchens with money), "Only this day" or "Every <weekday> until
 * <date>", and a note. One set of fields for every way in: the special dialog, the plate sheet and the log dialog, so a
 * special is never made in one place and fixed in another. It holds nothing; the parent keeps `value` and `newItems`
 * and sends them with `specialBody`.
 */
export function SpecialFields({
  value,
  onChange,
  date,
  today,
  catalogue,
  newItems,
  onNewItems,
  usualMeal,
  people,
  withMoney,
  onRestore,
}: {
  value: SpecialDraft;
  onChange: (next: SpecialDraft) => void;
  /** The first (or only) day. */
  date: IsoDate;
  today: IsoDate;
  catalogue: readonly CatalogueItem[];
  newItems: readonly NewItemDraft[];
  onNewItems: (next: NewItemDraft[]) => void;
  /** The meal the menu serves that day, for "Instead of Thali for 31 people". */
  usualMeal: string;
  /** How many people the service has that day. */
  people: number;
  withMoney: boolean;
  onRestore?: (id: string) => string;
}) {
  const meals = useMemo(() => catalogue.filter((i) => i.kind === "meal"), [catalogue]);
  const live = useMemo(() => liveOn(meals, today), [meals, today]);
  const options: ComboOption[] = [
    ...live.map((m) => ({ value: m.id, label: m.name, detail: m.unit })),
    ...newItems
      .filter((n) => n.kind === "meal")
      .map((n) => ({ value: n.ref, label: n.name || "New meal" })),
  ];
  const archived: ComboOption[] = onRestore
    ? meals.filter((m) => !live.includes(m)).map((m) => ({ value: m.id, label: m.name }))
    : [];
  const set = (patch: Partial<SpecialDraft>) => onChange({ ...value, ...patch });
  const made = newItems.find((n) => n.ref === value.mealId);
  const day = weekday(date, "long");

  return (
    <div className="flex flex-col gap-4" data-slot="special-fields">
      <div className="flex flex-col gap-1">
        <Label htmlFor="special-meal">Meal</Label>
        <CreatableCombobox
          id="special-meal"
          aria-label="Meal"
          value={value.mealId}
          onValueChange={(id) => set({ mealId: id })}
          options={options}
          archived={archived}
          onCreate={(name) => {
            const n = newItem(
              newItems.map((x) => x.ref),
              "meal",
              name,
            );
            onNewItems([...newItems, n]);
            return n.ref;
          }}
          onRestore={onRestore}
          placeholder="Choose or type a meal"
        />
      </div>
      {made ? (
        <InlineCreate
          item={made}
          onChange={(next) => onNewItems(newItems.map((x) => (x.ref === made.ref ? next : x)))}
          onRemove={() => {
            onNewItems(newItems.filter((x) => x.ref !== made.ref));
            set({ mealId: null });
          }}
        />
      ) : null}

      <RadioGroup
        value={value.mode}
        onValueChange={(v) => set({ mode: v as SpecialMode })}
        aria-label="How it is served"
      >
        <Label className="flex items-start gap-2 font-normal">
          <RadioGroupItem value="optin" />
          <span className="flex flex-col">
            <span>People sign up</span>
            {value.mode === "optin" ? (
              <span className="text-sm text-muted-foreground">
                {specialConsequence("optin", usualMeal, people)}
              </span>
            ) : null}
          </span>
        </Label>
        <Label className="flex items-start gap-2 font-normal">
          <RadioGroupItem value="replace" />
          <span className="flex flex-col">
            <span>Everyone gets it</span>
            {value.mode === "replace" ? (
              <span className="text-sm text-muted-foreground">
                {specialConsequence("replace", usualMeal, people)}
              </span>
            ) : null}
          </span>
        </Label>
      </RadioGroup>

      {withMoney ? (
        <div className="flex max-w-48 flex-col gap-1">
          <Label htmlFor="special-price">Price (optional)</Label>
          <MoneyInput id="special-price" value={value.price} onChange={(v) => set({ price: v })} />
          <span className="text-xs text-muted-foreground">
            Left empty, it is priced like the meal.
          </span>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <ToggleGroup
          variant="outline"
          aria-label="How often"
          value={[value.repeat]}
          onValueChange={(v) => {
            const next = v[0];
            if (next === "once" || next === "weekly") set({ repeat: next });
          }}
        >
          <ToggleGroupItem value="once">Only this day</ToggleGroupItem>
          <ToggleGroupItem value="weekly">Every {day}</ToggleGroupItem>
        </ToggleGroup>
        {value.repeat === "weekly" ? (
          <div className="flex flex-col gap-1">
            <Label>Until</Label>
            <DateField
              value={value.until}
              onChange={(v) => set({ until: v })}
              min={date}
              today={today}
              label="Until"
              presets={false}
            />
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="special-note">Note (optional)</Label>
        <Textarea
          id="special-note"
          value={value.note}
          maxLength={500}
          rows={2}
          onChange={(e) => set({ note: e.target.value })}
        />
      </div>
    </div>
  );
}
