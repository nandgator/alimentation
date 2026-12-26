import type { PrepService } from "@alimentation/core";
import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { Words } from "../../../catalogue.ts";
import { prepGroups, prepSummary } from "./roll.ts";

/**
 * What to cook for one meal, above the roll: "31 plates · Roti 97 · Chicken curry 8 · Biryani joins 6", and under
 * Details the same by kind (the dishes, the changes, who joined, the extras). It is the server's own count of the day,
 * so it follows every change made to a plate.
 */
export function Prep({
  prep,
  words,
  lead,
}: {
  prep: PrepService;
  words: Words;
  /** What the line says before Details, in place of the summary: the page's own live counts. */
  lead?: ReactNode;
}) {
  const groups = prepGroups(prep, words);
  const summary =
    lead !== undefined ? (
      lead
    ) : (
      <p className="text-sm text-muted-foreground tabular-nums">
        <span className="sr-only">To cook: </span>
        {prepSummary(prep, words)}
      </p>
    );
  if (groups.length === 0) return summary;
  return (
    <Collapsible>
      {/* design: Details sits at the end of the summary's line, not on a line of its own */}
      <div className="flex flex-wrap items-center gap-x-1">
        {summary}
        <CollapsibleTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="group/prep text-muted-foreground pointer-fine:h-8"
            />
          }
        >
          Details
          <ChevronDownIcon
            aria-hidden="true"
            data-icon="inline-end"
            className="transition-transform group-aria-expanded/prep:rotate-180"
          />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          {groups.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {g.title}
              </h3>
              <ul className="mt-1 flex flex-col gap-0.5 text-sm">
                {g.lines.map((l) => (
                  <li key={l.text} className="flex justify-between gap-3 tabular-nums">
                    <span>{l.text}</span>
                    <span className="font-medium">{l.label}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
