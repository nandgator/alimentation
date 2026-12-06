import type { PrepService } from "@alimentation/core";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { Words } from "../../../catalogue.ts";
import { prepGroups, prepSummary } from "./roll.ts";

/**
 * What to cook for one meal, above the roll: "31 plates · Roti 97 · Chicken curry 8 · Biryani joins 6", and under
 * Details the same by kind (the dishes, the changes, who joined, the extras). It is the server's own count of the day,
 * so it follows every change made to a plate.
 */
export function Prep({ prep, words }: { prep: PrepService; words: Words }) {
  const groups = prepGroups(prep, words);
  return (
    <div className="flex flex-col">
      <p className="text-sm text-muted-foreground tabular-nums">
        <span className="sr-only">To cook: </span>
        {prepSummary(prep, words)}
      </p>
      {groups.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="group/prep -ml-2 h-8 text-muted-foreground"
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
      ) : null}
    </div>
  );
}
