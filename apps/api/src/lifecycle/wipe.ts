import { canonicalJson, must, sha256Hex } from "@alimentation/core";
import type { WorkspaceRow } from "../control/repo.ts";
import type { Bytes } from "../crypto/aead.ts";
import { readDsns } from "../directory.ts";
import { OUR_TABLES } from "../placement/external.ts";
import type { PlacementRef } from "../placement/types.ts";
import type { PlatformDeps } from "../platform/workspaces.ts";
import { ApiError, notFound } from "../workspace/errors.ts";

/** How long a workspace that has moved away, or a database it left behind, is kept before it goes. */
export const UNDO_DAYS = 7;

/** How long a move may take. One that has said nothing for longer has stopped, and no longer holds the kitchen. */
export const MOVE_PATIENCE_MS = 30 * 60_000;

export interface WipeReceipt {
  workspaceId: string;
  requestedAt: string;
  completedAt: string;
  manifest: Record<string, unknown>;
  digest: string;
}

export type WipeOutcome =
  | { done: true; receipt: WipeReceipt }
  /** The keys are already gone, so nothing can be read; removing the rest will be retried. */
  | { done: false; unreadable: true; retry: string };

/**
 * Removes a database and checks that it is gone. A database someone else owns loses
 * only what is ours (see `ExternalPlacement`). Safe to run again.
 */
export async function destroyDatabase(
  p: PlatformDeps,
  workspaceId: string,
  ref: PlacementRef,
  dsnEnc: Bytes,
): Promise<void> {
  const placement = p.placementFor(ref.kind);
  const dsns = await readDsns(p.keyring, workspaceId, dsnEnc);
  const creds = { ownerUrl: dsns.owner, appUrl: dsns.app };
  // A page still reading the kitchen when its keys go can deadlock the drop against that read: the read ends in
  // moments, so the drop is tried again.
  for (let attempt = 1; ; attempt++) {
    try {
      await placement.destroy(ref, creds);
      break;
    } catch (e) {
      if ((e as { code?: string }).code !== "40P01" || attempt >= 5) throw e;
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
  if (await placement.exists(ref, creds)) throw new Error("the database is still there");
}

/** Row counts per table, never contents: what the receipt can say was removed. */
async function countRows(
  p: PlatformDeps,
  row: WorkspaceRow,
): Promise<Record<string, number> | null> {
  try {
    const dsns = await readDsns(p.keyring, row.id, row.dsnEnc);
    const db = p.openDb(dsns.owner, { ephemeral: true });
    try {
      return await db.tx(async (tx) => {
        const out: Record<string, number> = {};
        for (const t of OUR_TABLES) {
          if (t === "meta" || t === "schema_migration") continue;
          out[t] = Number(
            must((await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.${t}`))[0])
              .n,
          );
        }
        return out;
      });
    } finally {
      await db.close();
    }
  } catch {
    return null;
  }
}

/** A retired copy goes the way a wiped workspace does: its keys first, then the database. */
export async function destroyRetired(
  p: PlatformDeps,
  r: { id: string; workspaceId: string; placement: PlacementRef; dsnEnc: Bytes },
): Promise<void> {
  await p.control.shredRetired(r.id);
  await destroyDatabase(p, r.workspaceId, r.placement, r.dsnEnc);
  await p.control.deleteRetired(r.id);
}

/**
 * Wipes a workspace, in this order and no other:
 *
 *   1. destroy its keys. From here nothing it held can be read, wherever it was copied
 *   2. remove any old copy left from a move
 *   3. remove its database
 *   4. remove its records here (members, invitations, usage) and the account of anyone who belonged nowhere else (the admins keep theirs)
 *   5. check each of those, and issue a receipt that names no one
 *
 * If a step after the first fails the workspace stays in `WIPING`, unreadable, and
 * housekeeping finishes it.
 */
export async function wipeWorkspace(p: PlatformDeps, workspaceId: string): Promise<WipeOutcome> {
  const row = await p.control.workspaceById(workspaceId);
  if (!row) {
    const done = await p.control.receipt(workspaceId);
    if (!done) throw notFound("Workspace");
    return { done: true, receipt: toReceipt(done) };
  }
  // Months that are being removed are removed for good or not at all; a wipe waits for that to be settled.
  if (row.state === "ARCHIVING")
    throw new ApiError(409, "busy", "Older months are being handed over. Try again in a moment.");
  const requestedAt = p.now();
  // A move that is running is sending this kitchen somewhere: deleting it half-way would leave the two sides apart.
  // One that stopped does not hold it, so a kitchen can always be deleted in the end.
  const moveStopped = new Date(requestedAt.getTime() - MOVE_PATIENCE_MS);
  if (row.state === "MIGRATING" && new Date(row.stateSince) >= moveStopped)
    throw new ApiError(
      409,
      "busy",
      "This kitchen is being moved. Try again once the move has ended.",
    );
  const resumed = row.state === "WIPING";
  // Counted before anything is destroyed, while the database can still be asked.
  const tables = resumed ? null : await countRows(p, row);
  const control = resumed ? null : await p.control.footprint(row.id);

  // Asked again as the keys go: a move or a hand-over may have begun while the rows were counted.
  if (!(await p.control.destroyKeys(row.id, moveStopped)))
    throw new ApiError(409, "busy", "Something else is happening to this kitchen. Try again soon.");
  p.directory.invalidate(row.slug);

  try {
    const retired = await p.control.retiredOf(row.id);
    for (const r of retired) await destroyRetired(p, { ...r, workspaceId: row.id });
    await destroyDatabase(p, row.id, row.placement, row.dsnEnc);
    const { accountsRemoved } = await p.control.deleteWorkspaceAndOrphans(row.id);

    // Check before saying so.
    const left = await p.control.workspaceById(row.id);
    const footprint = await p.control.footprint(row.id);
    const checks = {
      keysDestroyed: true,
      databaseGone: !(await p
        .placementFor(row.placement.kind)
        .exists(row.placement, await credsOf(p, row))),
      directoryEntryGone: left === undefined && (await p.directory.bySlug(row.slug)) === undefined,
      controlRecordsGone: Object.values(footprint).every((n) => n === 0),
    };
    if (!Object.values(checks).every(Boolean)) throw new Error("a check after the wipe failed");

    const manifest: Record<string, unknown> = {
      placement: row.placement.kind,
      rowsRemoved: tables,
      recordsHere: control,
      accountsRemoved,
      oldCopiesRemoved: retired.length,
      checks,
      resumedAfterInterruption: resumed,
      remains: [
        "this receipt",
        "a count-only platform event (no names)",
        "the database host's own recovery copy of a deleted project, for up to 7 days, unreadable without the destroyed key",
        "request logs at the edge, for a few days, carrying only a pseudonym that can no longer be linked to anything",
      ],
    };
    const completedAt = p.now();
    const digest = await sha256Hex(
      canonicalJson({ workspaceId: row.id, requestedAt: requestedAt.toISOString(), manifest }),
    );
    await p.control.insertReceipt({ workspaceId: row.id, requestedAt, manifest, digest });
    await p.control.event("workspace.wiped", row.id, { placement: row.placement.kind });
    return {
      done: true,
      receipt: {
        workspaceId: row.id,
        requestedAt: requestedAt.toISOString(),
        completedAt: completedAt.toISOString(),
        manifest,
        digest,
      },
    };
  } catch (e) {
    await p.control
      .event("workspace.wipe_retry", row.id, { step: String((e as Error).message).slice(0, 120) })
      .catch(() => undefined);
    return { done: false, unreadable: true, retry: "The rest is removed within the hour." };
  }
}

async function credsOf(p: PlatformDeps, row: WorkspaceRow) {
  const d = await readDsns(p.keyring, row.id, row.dsnEnc);
  return { ownerUrl: d.owner, appUrl: d.app };
}

// biome-ignore lint/suspicious/noExplicitAny: rows come back from the driver as untyped JSON
export function toReceipt(r: Record<string, any>): WipeReceipt {
  return {
    workspaceId: r.workspace_id,
    requestedAt: r.requested_at,
    completedAt: r.completed_at,
    manifest: r.manifest,
    digest: r.digest,
  };
}
