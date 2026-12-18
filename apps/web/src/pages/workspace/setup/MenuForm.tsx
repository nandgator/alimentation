import { dayName, type MenuVersion, type Weekday, weekOrder } from "@alimentation/core";
import { TriangleAlertIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { z } from "zod";
import { postJson } from "@/api";
import {
  type ComboOption,
  CreatableCombobox,
  CreatableMultiCombobox,
  DateField,
  FormField,
  InlineCreate,
  toast,
  useAppForm,
} from "@/components/app";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsNarrow } from "@/hooks/use-media-query";
import { inOrder, itemName, liveOn, offerable } from "../../../catalogue.ts";
import { date } from "../../../format.ts";
import {
  type Grid,
  gridFrom,
  mealsOnGrid,
  menuBody,
  setCell,
  setExtras,
  unservedDays,
  unservedWords,
} from "../../../menuGrid.ts";
import { type NewItemDraft, newItem } from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";
import { ABOUT_DATE, aboutDate, FormModal } from "./parts.tsx";
import { changedPrices, plateIn, typedPrices } from "./plateDrafts.ts";

const NOT_SERVED = "not-served";

const menuSchema = z.object({
  from: z.string().min(1, "Choose the date this menu starts"),
  note: z.string().max(500, "Use 500 characters or fewer"),
});

/**
 * A new menu, and everything it needs, in one dialog: the day grid (each cell a meal picked or typed in place), the
 * meals on it (what each holds, said in a line; a new one's unit and price), and the extras each service offers. A
 * meal or extra that does not exist yet is made where it is first needed and saved with the menu in one request. What
 * a meal holds is its plate, changed in one place only: Plate… on the meal. A new meal starts with none, one price. A kitchen with one service sees one column and no service name.
 * On a phone the grid is a card for each day, on a wide screen a table.
 */
export function MenuForm({
  last,
  replacing,
  working,
  onClose,
  onDone,
}: {
  last: MenuVersion | null;
  /** Edit this menu: it keeps its date, and what is saved takes its place (its month must not be closed). */
  replacing?: MenuVersion;
  working: readonly Weekday[];
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const withMoney = ws.money;
  const narrow = useIsNarrow();
  const services = inOrder(liveOn(boot.services, boot.today));
  const several = services.length >= 2;
  const meals = offerable(boot, "meal", boot.today);
  const addOns = offerable(boot, "addon", boot.today);
  // The first menu starts with the month, as people and prices do; a later one starts today.
  const start =
    replacing?.effectiveFrom ?? (boot.menu ? boot.today : `${boot.today.slice(0, 7)}-01`);
  const form = useAppForm(menuSchema, { from: start, note: "" });
  const note = form.watch("note");
  const initial = useRef<Grid>(gridFrom(last, services, [...meals, ...addOns]));
  const [grid, setGrid] = useState<Grid>(initial.current);
  const [newItems, setNewItems] = useState<NewItemDraft[]>([]);
  // The prices typed for what the menu makes: a new meal's and a new extra's.
  const [newPrices, setNewPrices] = useState<Record<string, string>>({});
  const from = form.watch("from") || start;

  const ids = services.map((s) => s.id);
  const days = weekOrder(boot.workspace.locale.weekStart).filter((d) => working.includes(d));
  const unserved = unservedDays(grid, ids, days);
  const words = unservedWords(unserved);
  const onGrid = mealsOnGrid(grid, ids, days);
  const refs = newItems.map((n) => n.ref);

  const mealOptions: ComboOption[] = useMemo(
    () => [
      { value: NOT_SERVED, label: "Not served" },
      ...meals.map((m) => ({ value: m.id, label: m.name })),
      ...newItems
        .filter((n) => n.kind === "meal")
        .map((n) => ({ value: n.ref, label: n.name || "New meal" })),
    ],
    [meals, newItems],
  );
  const addOnOptions: ComboOption[] = useMemo(
    () => [
      ...addOns.map((a) => ({ value: a.id, label: a.name, detail: a.unit })),
      ...newItems
        .filter((n) => n.kind === "addon")
        .map((n) => ({ value: n.ref, label: n.name || "New extra", detail: n.unit })),
    ],
    [addOns, newItems],
  );
  const nameOf = (id: string): string =>
    newItems.find((n) => n.ref === id)?.name || itemName(boot, id);

  const makeMeal = (name: string): string => {
    const made = newItem(refs, "meal", name);
    setNewItems([...newItems, made]);
    return made.ref;
  };
  const makeExtra = (name: string): string => {
    const made = newItem(refs, "addon", name);
    setNewItems([...newItems, made]);
    return made.ref;
  };
  const change = (item: NewItemDraft) =>
    setNewItems(newItems.map((n) => (n.ref === item.ref ? item : n)));

  const cellLabel = (d: Weekday, sv: { name: string }) =>
    several ? `${dayName(d)}, ${sv.name}` : `Menu on ${dayName(d)}`;
  const cell = (d: Weekday, sv: { id: string; name: string }) => (
    <CreatableCombobox
      aria-label={cellLabel(d, sv)}
      value={grid.cells[sv.id]?.[d] ?? NOT_SERVED}
      options={mealOptions}
      placeholder="Choose or type a meal"
      onCreate={makeMeal}
      onValueChange={(id) => {
        // A refusal about the old grid is stale once the grid changes.
        form.clearErrors("root");
        setGrid(setCell(grid, sv.id, d, id === null || id === NOT_SERVED ? "" : id));
      }}
    />
  );

  const extraIds = [...new Set(Object.values(grid.extras).flat())];
  const changed = JSON.stringify(grid) !== JSON.stringify(initial.current) || newItems.length > 0;
  /** What a meal already made holds from the menu's date, in a line. */
  const holds = (id: string): string => {
    const lines = plateIn(boot.plates, id, from)?.lines ?? [];
    return lines.length > 0
      ? lines.map((l) => itemName(boot, l.dishId)).join(", ")
      : "Just the meal, no dishes";
  };

  return (
    <FormModal
      form={form}
      title={replacing ? `Edit the menu from ${date(replacing.effectiveFrom)}` : "New menu"}
      size="wide"
      description={
        replacing
          ? "What you save takes the place of this menu, as long as its month is not closed."
          : "A menu applies from its date onwards. A menu for a date that already has one replaces it, as long as that month is not closed."
      }
      submitLabel="Save menu"
      busyLabel="Saving…"
      onClose={onClose}
      serverFields={{ [ABOUT_DATE]: "from" }}
      changed={changed}
      onSubmit={async (v) => {
        if (words) throw new Error(words);
        const used = new Set<string>([...onGrid, ...extraIds]);
        // What the menu makes is billed from its first day, so it needs a price before it is saved.
        const fresh = [...used].filter((x) => x.startsWith("new:"));
        if (withMoney) {
          const missing = fresh.find((x) => typedPrices([x], newPrices).length === 0);
          if (missing) throw new Error(`${nameOf(missing) || "The new meal"}: enter a price.`);
        }
        try {
          await postJson(
            `${ws.api}/menus`,
            menuBody(grid, ids, days, v.from, v.note, {
              newItems: newItems.filter((n) => used.has(n.ref)),
              prices: withMoney ? changedPrices(typedPrices(fresh, newPrices), boot.rateCard) : [],
            }),
          );
        } catch (e) {
          throw aboutDate(e);
        }
        toast.success(`Menu added from ${date(v.from)}.`);
        onDone();
      }}
    >
      {replacing ? (
        <p className="text-sm">
          <span className="font-medium">Applies from</span> {date(replacing.effectiveFrom)}. The
          date stays; what you save takes this menu's place.
        </p>
      ) : (
        <FormField name="from" label="Applies from">
          {(f) => (
            <DateField
              id={f.id}
              aria-invalid={f["aria-invalid"]}
              aria-describedby={f["aria-describedby"]}
              value={f.value}
              onChange={f.onChange}
              onBlur={f.onBlur}
              presets={false}
              today={boot.today}
              label="Menu applies from"
            />
          )}
        </FormField>
      )}

      <p className="text-sm text-muted-foreground">
        Every day the kitchen cooks needs a meal{several ? " in at least one service" : ""}. Type a
        new name to make the meal here.
      </p>
      {narrow ? (
        <ul className="flex flex-col gap-3" aria-label="Menu by day">
          {days.map((d) => (
            <li key={d} className="flex flex-col gap-2 rounded-lg border p-3">
              <h3 className="font-medium">{dayName(d)}</h3>
              {services.map((sv) => (
                <div key={sv.id} className="flex flex-col gap-1">
                  <span aria-hidden="true" className="text-sm text-muted-foreground">
                    {several ? sv.name : "Meal"}
                  </span>
                  {cell(d, sv)}
                </div>
              ))}
            </li>
          ))}
        </ul>
      ) : (
        <Table aria-label="Menu by day">
          <TableHeader>
            <TableRow>
              <TableHead>Day</TableHead>
              {services.map((sv) => (
                <TableHead key={sv.id}>{several ? sv.name : "Meal"}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {days.map((d) => (
              <TableRow key={d}>
                <TableHead scope="row" className="font-medium">
                  {dayName(d)}
                </TableHead>
                {services.map((sv) => (
                  <TableCell key={sv.id}>{cell(d, sv)}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {words ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm text-warning-foreground"
        >
          <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {words}
        </div>
      ) : null}

      {onGrid.length > 0 ? (
        <section className="flex flex-col gap-2" aria-labelledby="meals-title">
          <h3 id="meals-title" className="font-medium">
            Meals on this menu
          </h3>
          <p className="text-sm text-muted-foreground">
            What a meal holds is its plate: change it with Plate… on the meal, under What you serve.
            A meal made here starts {withMoney ? "as one price" : "as just the meal"}, with no
            dishes.
          </p>
          <ul className="flex flex-col divide-y rounded-lg border">
            {onGrid.map((id) => {
              const made = newItems.find((n) => n.ref === id);
              return made ? (
                <li key={id} className="p-3">
                  <InlineCreate
                    item={made}
                    onChange={change}
                    price={withMoney ? (newPrices[id] ?? "") : undefined}
                    onPrice={withMoney ? (v) => setNewPrices({ ...newPrices, [id]: v }) : undefined}
                  />
                </li>
              ) : (
                <li
                  key={id}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-3 text-sm"
                >
                  <span className="font-medium">{nameOf(id)}</span>
                  <span className="text-muted-foreground">{holds(id)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {services.map((sv) => (
        <div key={sv.id} className="flex flex-col gap-1">
          <Label htmlFor={`extras-${sv.id}`}>{several ? `Extras in ${sv.name}` : "Extras"}</Label>
          <p className="text-sm text-muted-foreground">
            Add-ons people can ask for on top of their meal.
          </p>
          <CreatableMultiCombobox
            id={`extras-${sv.id}`}
            aria-label={several ? `Extras in ${sv.name}` : "Extras"}
            values={grid.extras[sv.id] ?? []}
            options={addOnOptions}
            placeholder="Choose or type an extra"
            onCreate={makeExtra}
            onValuesChange={(next) => setGrid(setExtras(grid, sv.id, next))}
          />
        </div>
      ))}
      {newItems
        .filter((n) => n.kind === "addon" && extraIds.includes(n.ref))
        .map((n) => (
          <InlineCreate
            key={n.ref}
            item={n}
            onChange={change}
            price={withMoney ? (newPrices[n.ref] ?? "") : undefined}
            onPrice={withMoney ? (v) => setNewPrices({ ...newPrices, [n.ref]: v }) : undefined}
            onRemove={() => {
              setNewItems(newItems.filter((x) => x.ref !== n.ref));
              setGrid({
                ...grid,
                extras: Object.fromEntries(
                  Object.entries(grid.extras).map(([k, v]) => [k, v.filter((x) => x !== n.ref)]),
                ),
              });
            }}
          />
        ))}
      <FormField
        name="note"
        label="Note (optional)"
        description={`${note.length} of 500 characters`}
      >
        {(f) => <Input {...f} maxLength={500} autoComplete="off" />}
      </FormField>
    </FormModal>
  );
}
