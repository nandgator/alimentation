import { formatQty, PORTIONS, parseQty } from "@alimentation/core";
import type { ComponentProps } from "react";
import { CountInput } from "@/components/app/CountInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * How much of something: a plain whole number, or, for an item that is counted in parts, a number the person types
 * (`1/2`, `3/8`, `1 1/2`, `0.25`) with the usual portions one tap away. The text is the person's own; read it with
 * `parseQty`. Nothing here needs money.
 */
export function QtyInput({
  value,
  onChange,
  parts,
  max,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "type" | "inputMode"> & {
  value: string;
  onChange: (value: string) => void;
  /** Whether the item takes parts. */
  parts: boolean;
  /** The largest quantity the item allows (in 120ths), so a portion that is too big is not offered. */
  max?: number;
}) {
  if (!parts) return <CountInput value={value} onChange={onChange} {...props} />;
  const current = parseQty(value);
  return (
    <div className="flex flex-col gap-2">
      <Input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className={cn("tabular-nums", props.className)}
        {...props}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d\s./¼½¾⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]+/g, ""))}
      />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Usual portions">
        {PORTIONS.filter((p) => max === undefined || p.qty <= max).map((p) => (
          <Button
            key={p.qty}
            type="button"
            size="sm"
            variant={current === p.qty ? "secondary" : "outline"}
            aria-pressed={current === p.qty}
            onClick={() => onChange(formatQty(p.qty))}
          >
            {p.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
