import { type CatalogueItem, formatQty, type IsoDate, type SpecialMode } from "@alimentation/core";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useMemo } from "react";
import { liveOn } from "@/catalogue";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { weekday } from "@/format";
import {
  type NewItemDraft,
  newItem,
  PART_USES,
  type PartDraft,
  type SpecialDraft,
  specialConsequence,
} from "@/plates";
import { type ComboOption, CreatableCombobox } from "./CreatableCombobox";
import { DateField } from "./DateField";
import { InlineCreate } from "./InlineCreate";
import { MoneyInput } from "./MoneyInput";
import { QtyInput } from "./QtyInput";

/**
 * A special: the meal (made on the way if it is new: one flat row for its name and unit, or none at all), the dishes
 * and add-ons it serves besides, each with how much and how it is served, how it is served with the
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
  const extras = useMemo(
    () => liveOn(catalogue, today).filter((i) => i.kind === "dish" || i.kind === "addon"),
    [catalogue, today],
  );
  const setPart = (key: string, patch: Partial<PartDraft>) =>
    set({ parts: value.parts.map((x) => (x.key === key ? { ...x, ...patch } : x)) });
  const addPart = () => {
    let n = value.parts.length;
    while (value.parts.some((x) => x.key === `p${n}`)) n++;
    set({ parts: [...value.parts, { key: `p${n}`, itemId: null, qty: "1", use: "fixed" }] });
  };
  const day = weekday(date, "long");

  return (
    <div className="flex flex-col gap-4" data-slot="special-fields">
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="special-meal">Meal</Label>
          {value.mealId !== null ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={() => {
                if (made) onNewItems(newItems.filter((x) => x.ref !== made.ref));
                set({ mealId: null });
              }}
            >
              Serve no meal
            </Button>
          ) : null}
        </div>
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
          placeholder="Choose or type a meal, or leave empty"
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

      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-sm font-medium">
            {value.mealId === null ? "What it serves" : "Also served"}
          </h4>
          <Button type="button" variant="outline" size="sm" onClick={addPart}>
            <PlusIcon /> Add a dish or add-on
          </Button>
        </div>
        {value.parts.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {value.parts.map((x) => {
              const it = extras.find((i) => i.id === x.itemId);
              const uses = it ? PART_USES[it.kind as "dish" | "addon"] : PART_USES.dish;
              return (
                <li
                  key={x.key}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border p-3"
                >
                  <Dropdown
                    id={`part-${x.key}`}
                    aria-label="Dish or add-on"
                    className="w-full"
                    placeholder="Choose a dish or add-on"
                    value={x.itemId ?? ""}
                    onChange={(e) => {
                      const next = extras.find((i) => i.id === e.target.value);
                      const fits = next
                        ? PART_USES[next.kind as "dish" | "addon"].some((u) => u.use === x.use)
                        : true;
                      setPart(x.key, {
                        itemId: e.target.value,
                        ...(fits ? {} : { use: "fixed" }),
                      });
                    }}
                  >
                    {(["dish", "addon"] as const).map((kind) => {
                      const of = extras.filter((i) => i.kind === kind);
                      return of.length > 0 ? (
                        <optgroup key={kind} label={kind === "dish" ? "Dishes" : "Add-ons"}>
                          {of.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name}
                            </option>
                          ))}
                        </optgroup>
                      ) : null;
                    })}
                  </Dropdown>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${it?.name ?? "this row"}`}
                    onClick={() => set({ parts: value.parts.filter((p) => p.key !== x.key) })}
                  >
                    <Trash2Icon />
                  </Button>
                  <div className="col-start-1 flex items-start gap-2">
                    {x.use !== "offered" ? (
                      <div className="flex shrink-0 items-center gap-2">
                        <QtyInput
                          id={`part-qty-${x.key}`}
                          aria-label={`How many ${it?.name ?? ""}`.trim()}
                          className="w-16"
                          parts={it?.fractions === true}
                          {...(it ? { max: it.maxQty * 120 } : {})}
                          value={x.qty}
                          onChange={(v) => setPart(x.key, { qty: v })}
                        />
                        {it ? (
                          <span className="text-sm text-muted-foreground">{it.unit}</span>
                        ) : null}
                      </div>
                    ) : null}
                    <Dropdown
                      id={`part-use-${x.key}`}
                      aria-label="How it is served"
                      className="min-w-0 flex-1"
                      value={x.use}
                      onChange={(e) => {
                        const use = e.target.value as PartDraft["use"];
                        setPart(x.key, {
                          use,
                          ...(x.use === "offered" && use !== "offered" && x.qty === ""
                            ? { qty: "1" }
                            : {}),
                        });
                      }}
                    >
                      {uses.map((u) => (
                        <option key={u.use} value={u.use}>
                          {u.label}
                        </option>
                      ))}
                    </Dropdown>
                  </div>
                  {x.use === "changeable" && it ? (
                    <p className="col-start-1 text-xs text-muted-foreground">
                      Each person may have from none to {formatQty(it.maxQty * 120)} {it.unit}; the
                      price follows.
                    </p>
                  ) : x.use === "offered" && it ? (
                    <p className="col-start-1 text-xs text-muted-foreground">
                      On the day&apos;s extras: people ask for it and pay for what they have.
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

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
            {value.parts.some((x) => x.use !== "offered")
              ? "For all it serves. Left empty, the meal's price and each dish or add-on at its own."
              : "Left empty, it is priced like the meal."}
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
