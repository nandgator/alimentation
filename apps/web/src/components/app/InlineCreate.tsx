import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { NewItemDraft } from "@/plates";
import { CountInput } from "./CountInput";
import { MoneyInput } from "./MoneyInput";

const KIND_WORD = { meal: "meal", dish: "dish", addon: "extra" } as const;

/**
 * One flat row for something made on the way, never a panel inside a panel: "New dish: Biryani · Unit · Most per
 * plate · Price". It holds nothing on the server. The parent keeps the draft (and `newItems` in the request that
 * saves it), so there is no nested dialog and Back closes the one dialog behind its discard prompt. `price` is shown
 * only in a kitchen with money (`onPrice` given).
 */
export function InlineCreate({
  item,
  onChange,
  price,
  onPrice,
  onRemove,
}: {
  item: NewItemDraft;
  onChange: (next: NewItemDraft) => void;
  price?: string;
  onPrice?: (value: string) => void;
  onRemove?: () => void;
}) {
  const kind = KIND_WORD[item.kind];
  return (
    <fieldset
      className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-dashed p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"
      data-slot="inline-create"
    >
      <legend className="px-1 text-xs font-medium text-muted-foreground">New {kind}</legend>
      <div className="col-span-2 flex flex-col gap-1 sm:col-span-1">
        <Label htmlFor={`${item.ref}-name`}>Name</Label>
        <Input
          id={`${item.ref}-name`}
          value={item.name}
          maxLength={60}
          onChange={(e) => onChange({ ...item, name: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${item.ref}-unit`}>Unit</Label>
        <Input
          id={`${item.ref}-unit`}
          value={item.unit}
          maxLength={20}
          onChange={(e) => onChange({ ...item, unit: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${item.ref}-max`}>
          {item.kind === "addon" ? "Most per order" : "Most per plate"}
        </Label>
        <CountInput
          id={`${item.ref}-max`}
          value={String(item.maxQty)}
          onChange={(v) => onChange({ ...item, maxQty: Math.min(99, Math.max(1, Number(v) || 1)) })}
        />
      </div>
      {onPrice ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${item.ref}-price`}>Price</Label>
          <MoneyInput id={`${item.ref}-price`} value={price ?? ""} onChange={onPrice} />
        </div>
      ) : null}
      {onRemove ? (
        <div className="flex items-end">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Do not add ${item.name || kind}`}
            onClick={onRemove}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
    </fieldset>
  );
}
