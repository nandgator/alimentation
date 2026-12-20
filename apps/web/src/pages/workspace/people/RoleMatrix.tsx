import { ROLE_ACTIONS, type Role, type Scope } from "@alimentation/core";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsNarrow } from "@/hooks/use-media-query";
import { ROLE_LABEL } from "../sections.ts";
import { Section } from "../setup/parts.tsx";

const ROLES: readonly Role[] = ["admin", "supplier", "consumer"];

const SCOPE_WORDS: Record<Scope, string> = {
  all: "Yes",
  own: "Their own",
  rule: "If the kitchen allows",
  none: "No",
};

/** One cell: a word a screen reader reads whole, and for "no" a dash a sighted reader takes in at a glance. */
function Reach({ scope }: { scope: Scope }) {
  if (scope === "none")
    return (
      <>
        <span aria-hidden="true" className="text-muted-foreground">
          -
        </span>
        <span className="sr-only">{SCOPE_WORDS.none}</span>
      </>
    );
  return (
    <span className={scope === "own" || scope === "rule" ? "text-muted-foreground" : "font-medium"}>
      {SCOPE_WORDS[scope]}
    </span>
  );
}

/**
 * What each role may do in this kitchen, from the one list the program keeps (`ROLE_ACTIONS`). A person who holds
 * several roles has all of them, and uses one at a time with "Acting as". A table from a 36rem column; below it, where
 * four columns leave a word a line, a list: each action, then the three roles on one line under it. It opens shut on
 * a phone, where it is the longest part of the page.
 */
export function RoleMatrix() {
  const areas = [...new Set(ROLE_ACTIONS.map((a) => a.area))];
  const narrow = useIsNarrow();
  const [open, setOpen] = useState(!narrow);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <Section
        title="What each role can do"
        description="A person can hold several roles. They use one at a time, with Acting as in the side menu."
        actions={
          <CollapsibleTrigger
            render={<Button type="button" variant="outline" size="sm" className="group/roles" />}
          >
            {open ? "Hide" : "Show"}
            <ChevronDownIcon
              aria-hidden="true"
              data-icon="inline-end"
              className="transition-transform group-aria-expanded/roles:rotate-180"
            />
          </CollapsibleTrigger>
        }
      >
        <CollapsibleContent>
          <div className="flex flex-col gap-4 @xl:hidden">
            {areas.map((area) => (
              // Named by its heading: a label as well would make each area ("Meals") read like a control.
              <section key={area}>
                <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {area}
                </h3>
                <ul className="mt-1.5 divide-y rounded-lg border">
                  {ROLE_ACTIONS.filter((a) => a.area === area).map((a) => (
                    <li key={a.id} className="flex flex-col gap-1 px-3 py-2.5 text-sm">
                      <p>
                        {a.what}
                        {a.note ? (
                          <span className="block text-xs text-muted-foreground">{a.note}</span>
                        ) : null}
                      </p>
                      <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
                        {ROLES.map((r) => (
                          <span key={r}>
                            <span className="text-muted-foreground">{ROLE_LABEL[r]}: </span>
                            <Reach scope={a.scope[r]} />
                          </span>
                        ))}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <div className="hidden overflow-x-auto rounded-lg border @xl:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>What</TableHead>
                  {ROLES.map((r) => (
                    <TableHead key={r} className="text-center">
                      {ROLE_LABEL[r]}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {areas.flatMap((area) => [
                  <TableRow key={area} className="bg-muted/40 hover:bg-muted/40">
                    <TableCell
                      colSpan={4}
                      className="text-xs font-medium tracking-wide text-muted-foreground uppercase"
                    >
                      {area}
                    </TableCell>
                  </TableRow>,
                  ...ROLE_ACTIONS.filter((a) => a.area === area).map((a) => (
                    <TableRow key={a.id}>
                      <TableCell className="whitespace-normal">
                        {a.what}
                        {a.note ? (
                          <span className="block text-xs text-muted-foreground">{a.note}</span>
                        ) : null}
                      </TableCell>
                      {ROLES.map((r) => (
                        <TableCell key={r} className="text-center">
                          <Reach scope={a.scope[r]} />
                        </TableCell>
                      ))}
                    </TableRow>
                  )),
                ])}
              </TableBody>
            </Table>
          </div>
        </CollapsibleContent>
      </Section>
    </Collapsible>
  );
}
