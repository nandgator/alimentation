import type { IsoDate } from "@alimentation/core";
import { DateField } from "@/components/app";
import { Button } from "@/components/ui/button";
import { dayChips } from "../today/days.ts";

/**
 * The day to act on: chips for the next days (one that the kitchen does not serve is off, with the reason as its
 * title) and a picker for any other. Shared by every form that asks which day.
 */
export function DayChoice({
  id,
  value,
  onChange,
  onBlur,
  today,
  min,
  max,
  closedReason,
  invalid,
  describedBy,
}: {
  id?: string;
  value: string;
  onChange: (iso: IsoDate) => void;
  onBlur?: () => void;
  today: IsoDate;
  min: IsoDate;
  max: IsoDate;
  /** Why the kitchen serves nothing on a day, or null. */
  closedReason: (iso: IsoDate) => string | null;
  invalid?: boolean | undefined;
  describedBy?: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label="Days" className="flex flex-wrap gap-2">
        {dayChips(today, 8).map((c) => (
          <Button
            key={c.iso}
            type="button"
            variant={value === c.iso ? "default" : "outline"}
            aria-pressed={value === c.iso}
            disabled={value !== c.iso && closedReason(c.iso) !== null}
            title={value !== c.iso ? (closedReason(c.iso) ?? undefined) : undefined}
            onClick={() => onChange(c.iso)}
          >
            {c.label}
          </Button>
        ))}
      </div>
      <DateField
        {...(id ? { id } : {})}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        value={value}
        onChange={(d) => onChange(d as IsoDate)}
        {...(onBlur ? { onBlur } : {})}
        min={min}
        max={max}
        today={today}
        presets={false}
        label="Choose another day"
        placeholder="Another day"
      />
    </div>
  );
}
