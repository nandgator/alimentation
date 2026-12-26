import { addDays, type IsoDate, type ResolvedPlate } from "@alimentation/core";
import { useMemo, useRef, useState } from "react";
import { z } from "zod";
import { postJson } from "@/api";
import {
  type ComboOption,
  CreatableCombobox,
  DateField,
  FormField,
  InlineCreate,
  toast,
  useAppForm,
} from "@/components/app";
import { Label } from "@/components/ui/label";
import { itemName } from "../../../catalogue.ts";
import { date as dateText } from "../../../format.ts";
import { draftFromVersion, type NewItemDraft, newItem } from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";
import { ABOUT_DATE, aboutDate, FormModal } from "../setup/parts.tsx";
import { plateProblem, plateRequest, pricesFrom } from "../setup/plateDrafts.ts";

const schema = z.object({ from: z.string().min(1, "Choose the date this starts") });

/**
 * The admin's "Add another option" for one slot of a plate: pick a dish (or make one, with its price in a kitchen with
 * money) that people may swap that slot for. A plate is never changed after the fact, so it is saved as the meal's next
 * plate: today's, or tomorrow's when the plate already starts today. Everything else on the plate stays as it is.
 */
export function AddOptionDialog({
  plate,
  slotId,
  onClose,
  onDone,
}: {
  plate: ResolvedPlate;
  slotId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const withMoney = ws.money;
  const version = plate.version;
  const first = version?.effectiveFrom === boot.today;
  const form = useAppForm(schema, { from: first ? addDays(boot.today, 1) : boot.today });
  const base = useRef(draftFromVersion(version, pricesFrom(boot.rateCard)));
  const [dish, setDish] = useState<string | null>(null);
  const [made, setMade] = useState<NewItemDraft[]>([]);
  const [price, setPrice] = useState("");
  const slot = plate.lines.find((l) => l.slotId === slotId);
  const options: ComboOption[] = useMemo(() => {
    const taken = new Set([slotId, ...(slot?.swaps ?? [])]);
    const today = boot.today;
    return [
      ...boot.catalogue
        .filter(
          (i) =>
            i.kind === "dish" &&
            !taken.has(i.id) &&
            (i.archivedOn === null || i.archivedOn > today),
        )
        .map((i) => ({ value: i.id, label: i.name, detail: i.unit })),
      ...made.map((n) => ({ value: n.ref, label: n.name || "New dish", detail: n.unit })),
    ];
  }, [boot.catalogue, boot.today, made, slot, slotId]);
  const name = itemName(boot, slotId);
  const fresh = made.find((n) => n.ref === dish);
  return (
    <FormModal
      form={form}
      title={`Another option for ${name}`}
      description="What people may swap it for, from a date. Plates are never changed after the fact: this is saved as the meal's next plate."
      submitLabel="Add option"
      busyLabel="Saving…"
      onClose={onClose}
      serverFields={{ [ABOUT_DATE]: "from" }}
      changed={dish !== null}
      onSubmit={async (v) => {
        const mealId = plate.mealId;
        if (!version || dish === null || mealId === null) throw new Error("Choose a dish to add.");
        const draft = {
          ...base.current,
          lines: base.current.lines.map((l) =>
            l.dishId === slotId ? { ...l, swaps: [...l.swaps, dish] } : l,
          ),
          prices: fresh && price ? { ...base.current.prices, [dish]: price } : base.current.prices,
        };
        const opts = { catalogue: boot.catalogue, newItems: made, withMoney, card: boot.rateCard };
        const problem = plateProblem(itemName(boot, mealId), mealId, draft, opts);
        if (problem) throw new Error(problem);
        try {
          await postJson(
            `${ws.api}/plates`,
            plateRequest(mealId, v.from as IsoDate, draft, {
              newItems: made,
              withMoney,
              card: boot.rateCard,
            }),
          );
        } catch (e) {
          throw aboutDate(e);
        }
        toast.success(`${itemName(boot, dish)} added as an option from ${dateText(v.from)}.`);
        onDone();
      }}
    >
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
            label="Option applies from"
          />
        )}
      </FormField>
      <div className="flex flex-col gap-1">
        <Label htmlFor="add-option-dish">Dish</Label>
        <CreatableCombobox
          id="add-option-dish"
          aria-label="Dish"
          value={dish}
          onValueChange={setDish}
          options={options}
          onCreate={(n) => {
            const m = newItem(
              made.map((x) => x.ref),
              "dish",
              n,
            );
            setMade([...made, m]);
            return m.ref;
          }}
          placeholder="Choose or type a dish"
        />
      </div>
      {fresh ? (
        <InlineCreate
          item={fresh}
          onChange={(next) => setMade(made.map((x) => (x.ref === next.ref ? next : x)))}
          price={withMoney ? price : undefined}
          onPrice={withMoney ? setPrice : undefined}
          onRemove={() => {
            setMade(made.filter((x) => x.ref !== fresh.ref));
            setDish(null);
            setPrice("");
          }}
        />
      ) : null}
    </FormModal>
  );
}
