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
  const chips = dayChips(today, 8);
  // When none of the next days can be chosen, the chips are only a row of refusals: leave them out, and the picker
  // is the way to a day.
  const any = chips.some((c) => value === c.iso || closedReason(c.iso) === null);
  return (
    <div className="@container flex flex-col gap-2">
      {/* Rows of equal chips, as many to a row as fit "Tomorrow", so no day is left alone on a row of its own: three
          in a phone's sheet at 320, four from 352px (a phone at 390, a dialog), and all eight in one row from 768. */}
      {/* design: 22rem is the narrowest a row of four "Tomorrow"-wide chips fits */}
      {any ? (
        <div
          role="group"
          aria-label="Days"
          className="grid grid-cols-3 gap-2 @[22rem]:grid-cols-4 @3xl:grid-cols-8"
        >
          {chips.map((c) => (
            <Button
              key={c.iso}
              type="button"
              className="px-2"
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
      ) : null}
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
        label={any ? "Choose another day" : "Choose a day"}
        placeholder={any ? "Another day" : "Choose a day"}
      />
    </div>
  );
}
