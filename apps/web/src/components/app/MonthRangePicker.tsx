import { CalendarRangeIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { month as monthShort } from "@/format";

export interface MonthRangePreset {
  key: string;
  label: string;
  from: string;
  to: string;
}

/**
 * The months a page adds up, as one button that says them ("Oct – Nov 2026"). It opens the quick choices and a From
 * and a To; `months` are the months there are to choose, oldest first.
 */
export function MonthRangePicker({
  from,
  to,
  label,
  months,
  presets,
  onChange,
}: {
  from: string;
  to: string;
  /** The range in words, as the button says it. */
  label: string;
  months: readonly string[];
  presets: readonly MonthRangePreset[];
  onChange: (next: { from: string; to: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = (next: { from: string; to: string }) => {
    onChange(next);
    setOpen(false);
  };
  const newestFirst = [...months].reverse();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            icon={<CalendarRangeIcon />}
            aria-label={`Months shown: ${label}`}
          >
            {label}
            <ChevronDownIcon aria-hidden="true" data-icon="inline-end" />
          </Button>
        }
      />
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <PopoverHeader>
          <PopoverTitle>Months shown</PopoverTitle>
          <PopoverDescription>
            The figures add up every month from the first to the last.
          </PopoverDescription>
        </PopoverHeader>
        <div className="flex flex-col gap-1">
          {presets.map((p) => (
            <Button
              key={p.key}
              type="button"
              variant={p.from === from && p.to === to ? "secondary" : "ghost"}
              aria-pressed={p.from === from && p.to === to}
              className="justify-start"
              onClick={() => pick({ from: p.from, to: p.to })}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 border-t pt-3">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="range-from">From</Label>
            <Dropdown
              id="range-from"
              className="w-full"
              value={from}
              onChange={(e) =>
                onChange({ from: e.target.value, to: e.target.value > to ? e.target.value : to })
              }
            >
              {newestFirst.map((m) => (
                <option key={m} value={m}>
                  {monthShort(m)}
                </option>
              ))}
            </Dropdown>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="range-to">To</Label>
            <Dropdown
              id="range-to"
              className="w-full"
              value={to}
              onChange={(e) =>
                onChange({
                  from: e.target.value < from ? e.target.value : from,
                  to: e.target.value,
                })
              }
            >
              {newestFirst.map((m) => (
                <option key={m} value={m}>
                  {monthShort(m)}
                </option>
              ))}
            </Dropdown>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
