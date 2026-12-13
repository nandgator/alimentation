import { ROLE_ACTIONS, type Role, type Scope } from "@alimentation/core";
import { LockIcon } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
 * several roles has all of them, and uses one at a time with "Acting as".
 */
export function RoleMatrix() {
  const areas = [...new Set(ROLE_ACTIONS.map((a) => a.area))];
  return (
    <Section
      title="What each role can do"
      description="A person can hold several roles. They use one at a time, with Acting as in the side menu."
    >
      <div className="overflow-x-auto rounded-lg border">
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
                    <span className="inline-flex items-start gap-1.5">
                      <span>{a.what}</span>
                      {a.enforced ? (
                        <LockIcon
                          aria-label="Also enforced by the database"
                          className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        />
                      ) : null}
                    </span>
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
      <p className="mt-2 text-xs text-muted-foreground">
        A lock marks what the database itself refuses to anyone else, whatever the app does.
      </p>
    </Section>
  );
}
