import type { Role } from "@alimentation/core";

/** What an invitation link says about itself before anyone signs in (`GET /api/invites/preview`): nothing more. */
export interface InvitePreview {
  kitchen: string;
  role: Role;
}

const ROLE_IN_WORDS: Record<Role, string> = {
  admin: "an admin",
  supplier: "a cook",
  consumer: "a consumer",
};

export const previewPath = (token: string) =>
  `/api/invites/preview?token=${encodeURIComponent(token)}`;

/** The sentence the Join page leads with: which kitchen, and as what. */
export const invitedTo = (p: InvitePreview): string =>
  `You have been invited to join ${p.kitchen} as ${ROLE_IN_WORDS[p.role]}.`;
