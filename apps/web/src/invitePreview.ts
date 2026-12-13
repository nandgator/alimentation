import type { Role } from "@alimentation/core";

/** What an invitation link says about itself before anyone signs in (`GET /api/invites/preview`): nothing more. */
export interface InvitePreview {
  kitchen: string;
  /** Every role the person invited holds, highest first. */
  roles: Role[];
}

const ROLE_IN_WORDS: Record<Role, string> = {
  admin: "an admin",
  supplier: "a cook",
  consumer: "a consumer",
};

export const previewPath = (token: string) =>
  `/api/invites/preview?token=${encodeURIComponent(token)}`;

/** The sentence the Join page leads with: which kitchen, and as what ("an admin and a cook"). */
export const invitedTo = (p: InvitePreview): string => {
  const words = p.roles.map((r) => ROLE_IN_WORDS[r]);
  const last = words.pop();
  return `You have been invited to join ${p.kitchen} as ${words.length > 0 ? `${words.join(", ")} and ${last}` : last}.`;
};
