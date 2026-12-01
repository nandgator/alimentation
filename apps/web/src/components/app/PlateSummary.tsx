import type { ResolvedPlate } from "@alimentation/core";
import { CalendarClockIcon, CalendarDaysIcon, SparklesIcon, UtensilsIcon } from "lucide-react";
import type { Words } from "@/catalogue";
import { Badge } from "@/components/ui/badge";
import { type ChipSource, SOURCE_WORD, summaryChips } from "@/plates";

const ICON: Record<ChipSource, typeof UtensilsIcon> = {
  menu: UtensilsIcon,
  standing: CalendarClockIcon,
  day: CalendarDaysIcon,
  special: SparklesIcon,
};

/**
 * A plate in a line of chips: "Chicken curry · Roti 5 · Rice none". A chip carries a small icon for where it came
 * from (the menu, a regular change, a change for the day, a special) and says so to assistive technology. A dish at
 * its usual amount from the menu is plain, so a plate nobody changed reads as the menu's.
 */
export function PlateSummary({
  words,
  plate,
  className,
}: {
  words: Words;
  plate: ResolvedPlate;
  className?: string;
}) {
  const chips = summaryChips(words, plate);
  if (chips.length === 0) return null;
  return (
    <ul className={`flex flex-wrap gap-1 ${className ?? ""}`} aria-label="On the plate">
      {chips.map((c) => {
        const Icon = ICON[c.source];
        const changed = c.source === "standing" || c.source === "day";
        return (
          <li key={c.slotId}>
            <Badge variant={changed ? "secondary" : "outline"} title={SOURCE_WORD[c.source]}>
              {c.source !== "menu" ? <Icon aria-hidden="true" /> : null}
              {c.text}
              {c.source !== "menu" ? (
                <span className="sr-only"> ({SOURCE_WORD[c.source]})</span>
              ) : null}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}
