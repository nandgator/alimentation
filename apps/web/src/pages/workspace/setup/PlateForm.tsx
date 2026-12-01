import { addDays, type CatalogueItem } from "@alimentation/core";
import { useRef, useState } from "react";
import { z } from "zod";
import { postJson } from "@/api";
import { DateField, FormField, PlateEditor, toast, useAppForm } from "@/components/app";
import { date } from "../../../format.ts";
import type { NewItemDraft, PlateDraft } from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";
import { ABOUT_DATE, aboutDate, FormModal } from "./parts.tsx";
import { plateIn, plateProblem, plateRequest, startDraft } from "./plateDrafts.ts";

const schema = z.object({ from: z.string().min(1, "Choose the date this plate starts") });

/**
 * A meal's plate without a new menu: what it is made of and how it is priced, from a date. A plate that already starts
 * today cannot be rewritten, so the form starts from tomorrow then. Dishes are made on the way and saved with it.
 */
export function PlateForm({
  meal,
  onClose,
  onDone,
}: {
  meal: CatalogueItem;
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const withMoney = ws.money;
  const first = plateIn(boot.plates, meal.id, boot.today)?.effectiveFrom === boot.today;
  const form = useAppForm(schema, { from: first ? addDays(boot.today, 1) : boot.today });
  const start = useRef<PlateDraft>(startDraft(boot.plates, meal.id, boot.today, boot.rateCard));
  const [draft, setDraft] = useState<PlateDraft>(start.current);
  const [newItems, setNewItems] = useState<NewItemDraft[]>([]);
  return (
    <FormModal
      form={form}
      title={`Plate of ${meal.name}`}
      description="What the meal is made of, from a date. Plates are never changed after the fact: a new one applies from its date onwards."
      submitLabel="Save plate"
      busyLabel="Saving…"
      onClose={onClose}
      serverFields={{ [ABOUT_DATE]: "from" }}
      changed={JSON.stringify(draft) !== JSON.stringify(start.current) || newItems.length > 0}
      onSubmit={async (v) => {
        const opts = { catalogue: boot.catalogue, newItems, withMoney, card: boot.rateCard };
        const problem = plateProblem(meal.name, meal.id, draft, opts);
        if (problem) throw new Error(problem);
        try {
          await postJson(
            `${ws.api}/plates`,
            plateRequest(meal.id, v.from, draft, { newItems, withMoney, card: boot.rateCard }),
          );
        } catch (e) {
          throw aboutDate(e);
        }
        toast.success(`Plate saved from ${date(v.from)}.`);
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
            label="Plate applies from"
          />
        )}
      </FormField>
      <PlateEditor
        mealId={meal.id}
        mealName={meal.name}
        catalogue={boot.catalogue}
        today={boot.today}
        draft={draft}
        onDraft={setDraft}
        newItems={newItems}
        onNewItems={setNewItems}
        withMoney={withMoney}
      />
    </FormModal>
  );
}
