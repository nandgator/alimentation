import type { Role } from "@alimentation/core";
import type { Status } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { date } from "@/format";
import { onRequest, serviceName } from "../../../catalogue.ts";
import { takenOn } from "../../../enrolment.ts";
import { useWorkspace } from "../context.tsx";
import { ROLE_LABEL } from "../sections.ts";
import { accountState, type Invite, inviteOf, type Member } from "./model.ts";

/** The badge for an account: Active, Link made, Not invited or Disabled. */
export function accountStatus(m: Member, invites: readonly Invite[] = []): Status {
  switch (accountState(m, invites)) {
    case "disabled":
      return "disabled";
    case "active":
      return "active";
    case "link-made":
      return "invited";
    case "not-invited":
      return "projected";
  }
}

/**
 * What the badge says. "Not invited" says nobody has made a link, which is not the same as "Invited" (U24); "Link made"
 * says one is out and until when it works. Active and Disabled use the badge's own word.
 */
export function accountLabel(m: Member, invites: readonly Invite[] = []): string | undefined {
  const state = accountState(m, invites);
  if (state === "not-invited") return "Not invited";
  if (state === "link-made") {
    const until = inviteOf(m, invites)?.expiresAt.slice(0, 10);
    return until ? `Link made · works until ${date(until)}` : "Link made";
  }
  return undefined;
}

/** What a person eats today, in words: the services they take, or "None". Empty for the people who do not eat. */
export function useEats() {
  const ws = useWorkspace();
  return (m: Member): string => {
    const row = m.consumer ? m : undefined;
    if (!row) return "";
    const ids = takenOn(
      ws.boot.enrolments.filter(
        (e) =>
          e.personId === row.id &&
          !ws.boot.services.some((s) => s.id === e.serviceId && onRequest(s)),
      ),
      ws.boot.today,
    );
    // Every meal a person can be counted in, when there are several, is said in two words, not a list of them all.
    const counted = ws.boot.services.filter((s) => s.archivedOn === null && !onRequest(s));
    if (counted.length >= 2 && counted.every((s) => ids.includes(s.id))) return "Every meal";
    return ids.map((id) => serviceName(ws.boot, id)).join(", ") || "None";
  };
}

export function RoleBadges({ roles }: { roles: Role[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {roles.map((r) => (
        <Badge key={r} variant="outline">
          {ROLE_LABEL[r]}
        </Badge>
      ))}
    </span>
  );
}
