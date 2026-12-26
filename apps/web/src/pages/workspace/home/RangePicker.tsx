import type { Month } from "@alimentation/core";
import { MonthRangePicker } from "@/components/app";
import { monthsBetween, presets, type useHomeRange } from "./range.ts";

/** The Home's months: the quick choices and every month from the first to this one. */
export function RangePicker({ range }: { range: ReturnType<typeof useHomeRange> }) {
  return (
    <MonthRangePicker
      from={range.from}
      to={range.to}
      label={range.label}
      months={monthsBetween(range.first, range.current)}
      presets={presets(range.current, range.first)}
      onChange={(r) => range.set({ from: r.from as Month, to: r.to as Month })}
    />
  );
}
