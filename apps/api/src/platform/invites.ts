import type { Role } from "@alimentation/core";
import type { AccountRow } from "../control/repo.ts";
import { randomBytes, toBase64Url } from "../crypto/aead.ts";
import type { WorkspaceHandle } from "../directory.ts";
import type { Actor } from "../workspace/context.ts";
import { ApiError, forbidden, invalid } from "../workspace/errors.ts";
import type { PlatformDeps } from "./workspaces.ts";

const DAYS = 7;

/** The secret of a link, and what is kept of it. */
export const newToken = () => toBase64Url(randomBytes(24));
export const tokenHash = async (token: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));

/**
 * An invitation names an email and a person already created in the workspace. The
 * link is the only secret; only its hash is stored. Sending it is the admin's job
 * (a message to the person), so the platform needs no outbound email.
 */
export async function createInvite(
  p: PlatformDeps,
  handle: WorkspaceHandle,
  actor: Actor,
  inviter: AccountRow,
  personId: string,
  email: string,
): Promise<{ link: string; expiresAt: string; roles: Role[] }> {
  const address = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw invalid("Enter a valid email address.");
  const roles = await handle.service.rolesOf(actor, personId);
  if (roles.length === 0) throw invalid("That person holds no role to invite them to.");
  const token = newToken();
  const expiresAt = new Date(p.now().getTime() + DAYS * 86_400_000);
  await p.control.createInvite({
    workspaceId: handle.row.id,
    personId,
    email: address,
    tokenHash: await tokenHash(token),
    expiresAt,
    createdBy: inviter.id,
  });
  return {
    link: `${p.config.appOrigin}/join#${token}`,
    expiresAt: expiresAt.toISOString(),
    roles,
  };
}

/**
 * What a person holding an invitation link may learn before signing in: the kitchen's name and the roles offered, and
 * nothing else (not the email, the person, the inviter or the address of the kitchen). A token that is unknown, used,
 * expired or for a kitchen that is not running gives the same plain 404, so the answer says nothing about which.
 */
export async function previewInvite(
  p: PlatformDeps,
  token: string,
): Promise<{ kitchen: string; roles: Role[] }> {
  const inv = token ? await p.control.inviteByHash(await tokenHash(token)) : undefined;
  const live = inv && !inv.acceptedAt && new Date(inv.expiresAt).getTime() >= p.now().getTime();
  const handle = live ? await p.directory.byId(inv.workspaceId) : undefined;
  if (!inv || !handle || handle.info.state !== "ACTIVE")
    throw new ApiError(404, "not_found", "There is no such invitation.");
  return { kitchen: handle.info.name, roles: await liveRoles(handle, inv.personId) };
}

/** Every role the person holds now: the invitation is to the person, so the account is given all of them. */
async function liveRoles(handle: WorkspaceHandle, personId: string): Promise<Role[]> {
  return handle.appDb.tx(async (tx) => {
    const [row] = await tx.query<{ roles: Role[] }>("SELECT roles_of($1) AS roles", [personId]);
    return row?.roles ?? [];
  });
}

export async function acceptInvite(
  p: PlatformDeps,
  account: AccountRow,
  token: string,
): Promise<{ slug: string; roles: Role[] }> {
  const inv = await p.control.inviteByHash(await tokenHash(token));
  if (!inv || inv.acceptedAt || new Date(inv.expiresAt).getTime() < p.now().getTime()) {
    throw new ApiError(
      410,
      "invite_invalid",
      "That invitation is no longer valid. Ask for a new one.",
    );
  }
  if (inv.email !== account.email) {
    throw forbidden(
      `This invitation was sent to a different email address. Sign in with the address it was sent to.`,
    );
  }
  const handle = await p.directory.byId(inv.workspaceId);
  if (handle?.info.state !== "ACTIVE")
    throw new ApiError(
      409,
      "unavailable",
      "That workspace is not accepting new members right now.",
    );
  await handle.appDb.tx(
    async (tx) => void (await tx.query("SELECT bind_account($1, $2)", [inv.personId, account.id])),
  );
  const roles = await liveRoles(handle, inv.personId);
  for (const role of roles)
    await p.control.addMembership(account.id, handle.row.id, inv.personId, role);
  await p.control.markInviteAccepted(inv.id);
  return { slug: handle.row.slug, roles };
}

/**
 * Binds an account to the people that were waiting for its email: the ones a
 * workspace brought with it from another instance. Needs the sign-in provider to
 * have verified the address, which it does before an account is made. Returns how
 * many were claimed.
 */
export async function claimAutoInvites(p: PlatformDeps, account: AccountRow): Promise<number> {
  let claimed = 0;
  for (const inv of await p.control.pendingAutoInvites(account.email, p.now())) {
    try {
      const handle = await p.directory.byId(inv.workspaceId);
      if (handle?.info.state !== "ACTIVE") continue;
      await handle.appDb.tx(
        async (tx) =>
          void (await tx.query("SELECT bind_account($1, $2)", [inv.personId, account.id])),
      );
      for (const role of await liveRoles(handle, inv.personId))
        await p.control.addMembership(account.id, handle.row.id, inv.personId, role);
      await p.control.markInviteAccepted(inv.id);
      claimed++;
    } catch {
      // This one stays pending; the rest are not held up by it.
    }
  }
  return claimed;
}
