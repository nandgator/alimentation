import type { CatalogueItem, IsoDate } from "@alimentation/core";
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useMemo } from "react";
import { liveOn } from "@/catalogue";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import {
  type DraftIssue,
  type LineDraft,
  type NewItemDraft,
  newItem,
  newLine,
  type PlateDraft,
  plateNeeds,
} from "@/plates";
import { type ComboOption, CreatableCombobox, CreatableMultiCombobox } from "./CreatableCombobox";
import { InlineCreate } from "./InlineCreate";
import { MoneyInput } from "./MoneyInput";
import { QtyInput } from "./QtyInput";

/**
 * A meal's plate (the admin's "Recipe"): the dishes it holds, how much of each, whether a person may have more or
 * less, and what may stand in for each. The pricing mode, the plate price and "charge less" are shown only in a kitchen
 * with money; without it they keep their defaults. Dishes and swaps are made on the way (one flat row each, no panels
 * in panels) and live in the parent's `newItems` until it saves. The parent owns the draft, so it can keep it
 * (`saveDraft`) and send it (`plateBody`).
 */
export function PlateEditor({
  mealId,
  mealName,
  catalogue,
  today,
  draft,
  onDraft,
  newItems,
  onNewItems,
  withMoney,
  issues = [],
  onRestore,
}: {
  mealId: string;
  mealName: string;
  catalogue: readonly CatalogueItem[];
  today: IsoDate;
  draft: PlateDraft;
  onDraft: (next: PlateDraft) => void;
  newItems: readonly NewItemDraft[];
  onNewItems: (next: NewItemDraft[]) => void;
  withMoney: boolean;
  issues?: readonly DraftIssue[];
  /** Brings a retired dish back and returns its id. Absent: retired dishes are not offered. */
  onRestore?: (id: string) => string;
}) {
  const dishes = useMemo(() => catalogue.filter((i) => i.kind === "dish"), [catalogue]);
  const live = useMemo(() => liveOn(dishes, today), [dishes, today]);
  const options: ComboOption[] = useMemo(
    () => [
      ...live.map((d) => ({ value: d.id, label: d.name, detail: d.unit })),
      ...newItems
        .filter((n) => n.kind === "dish")
        .map((n) => ({ value: n.ref, label: n.name || "New dish", detail: n.unit })),
    ],
    [live, newItems],
  );
  const archived: ComboOption[] = useMemo(
    () =>
      onRestore
        ? dishes.filter((d) => !live.includes(d)).map((d) => ({ value: d.id, label: d.name }))
        : [],
    [dishes, live, onRestore],
  );
  const needs = useMemo(
    () => new Set(withMoney ? plateNeeds(mealId, draft) : []),
    [mealId, draft, withMoney],
  );

  const set = (patch: Partial<PlateDraft>) => onDraft({ ...draft, ...patch });
  const setLine = (key: string, patch: Partial<LineDraft>) =>
    set({ lines: draft.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) });
  const setPrice = (id: string, value: string) => set({ prices: { ...draft.prices, [id]: value } });
  const move = (i: number, by: -1 | 1) => {
    const lines = [...draft.lines];
    const [line] = lines.splice(i, 1);
    if (line) lines.splice(i + by, 0, line);
    set({ lines });
  };
  const makeDish = (name: string): string => {
    const made = newItem(
      newItems.map((n) => n.ref),
      "dish",
      name,
    );
    onNewItems([...newItems, made]);
    return made.ref;
  };
  const nameOf = (id: string | null) =>
    id === null ? "" : (options.find((o) => o.value === id)?.label ?? "this dish");
  const unitOf = (id: string | null) =>
    live.find((d) => d.id === id)?.unit ?? newItems.find((n) => n.ref === id)?.unit ?? "";
  const priceField = (id: string, label: string) => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`price-${id}`} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <MoneyInput
        id={`price-${id}`}
        value={draft.prices[id] ?? ""}
        onChange={(v) => setPrice(id, v)}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-4" data-slot="plate-editor">
      {withMoney ? (
        <div className="flex flex-col gap-3">
          <RadioGroup
            value={draft.pricing}
            onValueChange={(v) => set({ pricing: v as PlateDraft["pricing"] })}
            aria-label={`How ${mealName} is priced`}
          >
            <Label className="flex items-start gap-2 font-normal">
              <RadioGroupItem value="plate" />
              <span>One price for the plate</span>
            </Label>
            <Label className="flex items-start gap-2 font-normal">
              <RadioGroupItem value="sum" />
              <span>Add up the dishes</span>
            </Label>
          </RadioGroup>
          {draft.pricing === "plate" ? (
            <div className="flex flex-wrap items-end gap-4">
              <div className="w-40">{priceField(mealId, `Price of ${mealName}`)}</div>
              <Label className="flex items-center gap-2 font-normal">
                <Switch
                  checked={draft.lessCredits}
                  onCheckedChange={(v) => set({ lessCredits: v })}
                />
                Charge less when someone takes less
              </Label>
            </div>
          ) : null}
        </div>
      ) : null}

      <ul className="flex flex-col gap-3">
        {draft.lines.map((l, i) => {
          const own = issues.filter((x) => x.lineKey === l.key);
          return (
            <li key={l.key} className="flex flex-col gap-3 rounded-lg border p-3">
              <div className="flex items-end gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label htmlFor={`dish-${l.key}`}>Dish</Label>
                  <CreatableCombobox
                    id={`dish-${l.key}`}
                    aria-label="Dish"
                    value={l.dishId}
                    onValueChange={(id) => setLine(l.key, { dishId: id })}
                    options={options}
                    archived={archived}
                    onCreate={makeDish}
                    onRestore={onRestore}
                    placeholder="Choose or type a dish"
                    aria-invalid={own.length > 0}
                  />
                </div>
                <div className="flex shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${nameOf(l.dishId) || "this line"} up`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${nameOf(l.dishId) || "this line"} down`}
                    disabled={i === draft.lines.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${nameOf(l.dishId) || "this line"}`}
                    onClick={() => set({ lines: draft.lines.filter((x) => x.key !== l.key) })}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-4">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`qty-${l.key}`}>Usually</Label>
                  <div className="flex items-center gap-2">
                    <QtyInput
                      id={`qty-${l.key}`}
                      className="w-24"
                      parts={catalogue.find((i) => i.id === l.dishId)?.fractions === true}
                      value={l.qty}
                      onChange={(v) => setLine(l.key, { qty: v })}
                    />
                    <span className="text-sm text-muted-foreground">{unitOf(l.dishId)}</span>
                  </div>
                </div>
                <Label className="flex items-center gap-2 font-normal">
                  <Switch
                    checked={l.portion}
                    onCheckedChange={(v) => setLine(l.key, { portion: v })}
                  />
                  Can change how much
                </Label>
                {l.dishId && needs.has(l.dishId)
                  ? priceField(l.dishId, `Price of ${nameOf(l.dishId)}`)
                  : null}
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`swaps-${l.key}`}>Can swap for</Label>
                <CreatableMultiCombobox
                  id={`swaps-${l.key}`}
                  aria-label="Can swap for"
                  values={l.swaps}
                  onValuesChange={(swaps) =>
                    setLine(l.key, {
                      swaps,
                      variants: Object.fromEntries(
                        Object.entries(l.variants).filter(([k]) => swaps.includes(k)),
                      ),
                    })
                  }
                  options={options.filter((o) => o.value !== l.dishId)}
                  archived={archived}
                  onCreate={makeDish}
                  onRestore={onRestore}
                  placeholder="Add a dish people can have instead"
                />
              </div>
              {l.swaps.map((s) => (
                <div key={s} className="flex flex-wrap items-end gap-4">
                  <div className="flex flex-col gap-1">
                    <Label
                      htmlFor={`variant-${l.key}-${s}`}
                      className="text-xs text-muted-foreground"
                    >
                      Label for {nameOf(s)} (optional, like “Non veg”)
                    </Label>
                    <input
                      id={`variant-${l.key}-${s}`}
                      className="h-11 pointer-fine:h-9 w-48 rounded-lg border border-input bg-transparent px-2.5 text-base md:text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      value={l.variants[s] ?? ""}
                      maxLength={30}
                      onChange={(e) =>
                        setLine(l.key, { variants: { ...l.variants, [s]: e.target.value } })
                      }
                    />
                  </div>
                  {needs.has(s) ? priceField(s, `Price of ${nameOf(s)}`) : null}
                </div>
              ))}
              {own.map((x) => (
                <p key={x.message} role="alert" className="text-sm text-destructive">
                  {x.message}
                </p>
              ))}
            </li>
          );
        })}
      </ul>

      {newItems
        .filter((n) => n.kind === "dish")
        .map((n) => (
          <InlineCreate
            key={n.ref}
            item={n}
            onChange={(next) => onNewItems(newItems.map((x) => (x.ref === n.ref ? next : x)))}
            price={withMoney ? (draft.prices[n.ref] ?? "") : undefined}
            onPrice={withMoney && needs.has(n.ref) ? (v) => setPrice(n.ref, v) : undefined}
            onRemove={() => {
              onNewItems(newItems.filter((x) => x.ref !== n.ref));
              set({
                lines: draft.lines.map((l) => ({
                  ...l,
                  dishId: l.dishId === n.ref ? null : l.dishId,
                  swaps: l.swaps.filter((s) => s !== n.ref),
                })),
              });
            }}
          />
        ))}

      {issues
        .filter((x) => x.lineKey === null)
        .map((x) => (
          <p key={x.message} role="alert" className="text-sm text-destructive">
            {x.message}
          </p>
        ))}
      <div>
        <Button
          type="button"
          variant="outline"
          onClick={() => set({ lines: [...draft.lines, newLine()] })}
        >
          <PlusIcon /> Add dish
        </Button>
      </div>
    </div>
  );
}
