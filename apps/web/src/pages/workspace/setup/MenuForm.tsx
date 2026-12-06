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
  PlateEditor,
  toast,
  useAppForm,
} from "@/components/app";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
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
import { type NewItemDraft, newItem, type PlateDraft, plateBody } from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";
import { ABOUT_DATE, aboutDate, FormModal } from "./parts.tsx";
import { changedPrices, plateProblem, sameDraft, startDraft, typedPrices } from "./plateDrafts.ts";

const NOT_SERVED = "not-served";

const menuSchema = z.object({
  from: z.string().min(1, "Choose the date this menu starts"),
  note: z.string().max(500, "Use 500 characters or fewer"),
});

/**
 * A new menu, and everything it needs, in one dialog: the day grid (each cell a meal picked or typed in place), the
 * plate of each meal on it (dishes, what may be swapped, the price or prices), and the extras each service offers. A
 * meal, dish or extra that does not exist yet is made where it is first needed and saved with the menu in one request,
 * so nothing sends the admin to another screen. A kitchen with one service sees one column and no service name.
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
  const [edited, setEdited] = useState<Record<string, PlateDraft>>({});
  const [extraPrices, setExtraPrices] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string[]>([]);
  // Each meal's plate as it starts, kept so the same draft (and its line keys) is shown until it is edited.
  const starts = useRef(new Map<string, PlateDraft>());
  const startOf = (id: string): PlateDraft => {
    let d = starts.current.get(id);
    if (!d) {
      d = startDraft(boot.plates, id, start, boot.rateCard);
      starts.current.set(id, d);
    }
    return d;
  };
  const draftOf = (id: string): PlateDraft => edited[id] ?? startOf(id);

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
    setOpen((o) => [...o, made.ref]);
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

  /** Plates to send: every new meal's, and the plate of an existing meal only when it was changed. */
  const sentPlates = onGrid.filter((id) => {
    const e = edited[id];
    return id.startsWith("new:") || (e !== undefined && !sameDraft(e, startOf(id)));
  });
  const extraIds = [...new Set(Object.values(grid.extras).flat())];
  const changed =
    JSON.stringify(grid) !== JSON.stringify(initial.current) ||
    newItems.length > 0 ||
    sentPlates.length > 0;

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
        const bodies = [];
        const used = new Set<string>([...onGrid, ...extraIds]);
        const typed: { itemId: string; serviceId: null; amount: number }[] = [];
        for (const id of sentPlates) {
          const draft = draftOf(id);
          const problem = plateProblem(nameOf(id), id, draft, {
            catalogue: boot.catalogue,
            newItems,
            withMoney,
            card: boot.rateCard,
          });
          if (problem) throw new Error(problem);
          const {
            effectiveFrom: _from,
            newItems: _n,
            prices,
            ...plate
          } = plateBody(id, v.from, draft, { newItems, withMoney });
          bodies.push(plate);
          for (const l of plate.lines) {
            used.add(l.dishId);
            for (const s of l.swaps) used.add(s);
          }
          typed.push(...(prices ?? []));
        }
        if (withMoney) {
          const fresh = extraIds.filter((x) => x.startsWith("new:"));
          const missing = fresh.find((x) => typedPrices([x], extraPrices).length === 0);
          if (missing) throw new Error(`${nameOf(missing)}: enter a price.`);
          typed.push(...typedPrices(extraIds, extraPrices));
        }
        try {
          await postJson(
            `${ws.api}/menus`,
            menuBody(grid, ids, days, v.from, v.note, {
              plates: bodies,
              newItems: newItems.filter((n) => used.has(n.ref)),
              prices: withMoney ? changedPrices(typed, boot.rateCard) : [],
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
        <section className="flex flex-col gap-2" aria-labelledby="plates-title">
          <h3 id="plates-title" className="font-medium">
            Plates on this menu
          </h3>
          <p className="text-sm text-muted-foreground">
            {withMoney
              ? "What each meal is made of and what it costs. A meal with no dishes is just one price."
              : "What each meal is made of. A meal with no dishes is just a meal."}
          </p>
          <Accordion
            multiple
            className="rounded-lg border px-3"
            value={open}
            onValueChange={setOpen}
          >
            {onGrid.map((id) => {
              const isNew = id.startsWith("new:");
              const made = newItems.find((n) => n.ref === id);
              const touched = sentPlates.includes(id);
              return (
                <AccordionItem key={id} value={id}>
                  <AccordionTrigger>
                    <span>
                      {nameOf(id) || "New meal"}
                      {isNew || touched ? (
                        <span className="ml-2 font-normal text-muted-foreground">
                          {isNew ? "new" : "changed"}
                        </span>
                      ) : null}
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="flex flex-col gap-3">
                    {made ? <InlineCreate item={made} onChange={change} /> : null}
                    <PlateEditor
                      mealId={id}
                      mealName={nameOf(id) || "this meal"}
                      catalogue={boot.catalogue}
                      today={boot.today}
                      draft={draftOf(id)}
                      onDraft={(next) => setEdited({ ...edited, [id]: next })}
                      newItems={newItems}
                      onNewItems={setNewItems}
                      withMoney={withMoney}
                    />
                  </AccordionContent>
                </AccordionItem>
              );
            })}
          </Accordion>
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
            price={withMoney ? (extraPrices[n.ref] ?? "") : undefined}
            onPrice={withMoney ? (v) => setExtraPrices({ ...extraPrices, [n.ref]: v }) : undefined}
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
