import type { Limits, Role } from "@alimentation/core";
import { must } from "@alimentation/core";
import type { AgentScope } from "../agent-scopes.ts";
import type { Bytes } from "../crypto/aead.ts";
import type { Db, Row } from "../db/driver.ts";
import type { PlacementRef } from "../placement/types.ts";
import { ApiError } from "../workspace/errors.ts";

// biome-ignore lint/suspicious/noExplicitAny: rows come back from the driver as untyped JSON
type R = Record<string, any>;

/**
 * The links still out for a person: not used, and made by an admin (one made for a kitchen that moved here is bound at
 * sign-in, and is not a link anyone holds). A used one stays, as the record of who joined. Gone, a link is refused like
 * any unknown one.
 */
const CANCEL_INVITES =
  "DELETE FROM invite WHERE workspace_id = $1 AND person_id = $2 AND accepted_at IS NULL AND NOT auto RETURNING id";

export interface AccountRow {
  id: string;
  email: string;
  displayName: string | null;
}

export type RetentionState = "none" | "due" | "offered" | "overdue";

/**
 * What the daily look at a kitchen's older months left in the control database. Metadata only: a state, the first
 * month still live, counts, and the bookkeeping of the two things housekeeping does for it (compacting, and the
 * one extension of the grace). It never holds a name, a figure of money or a byte of the months themselves.
 */
export interface RetentionMeta {
  state: RetentionState;
  /** The first month still held live, as `YYYY-MM`, or null for a kitchen with nothing yet. */
  retainedFrom: string | null;
  liveBytes: number;
  liveRows: number;
  /** How many hand-overs the kitchen's database records. */
  cuts: number;
  /** The day it was last looked at. */
  scannedOn: string | null;
  /** The control database says months were handed over that the kitchen's database no longer records. */
  restored: boolean;
  /** The tables were emptied but not yet compacted. */
  vacuumPending: boolean;
  /** The extended last day for writes while over the limit, and the `overSince` it was given for. */
  graceUntil: string | null;
  graceFor: string | null;
}

const toRetention = (r: R | null | undefined): RetentionMeta => ({
  state: r?.state ?? "none",
  retainedFrom: r?.retainedFrom ?? null,
  liveBytes: r?.liveBytes ?? 0,
  liveRows: r?.liveRows ?? 0,
  cuts: r?.cuts ?? 0,
  scannedOn: r?.scannedOn ?? null,
  restored: r?.restored ?? false,
  vacuumPending: r?.vacuumPending ?? false,
  graceUntil: r?.graceUntil ?? null,
  graceFor: r?.graceFor ?? null,
});

export type WorkspaceState = "ACTIVE" | "MIGRATING" | "ARCHIVING" | "MOVED" | "WIPING";

export interface WorkspaceRow {
  id: string;
  slug: string;
  displayName: string;
  state: WorkspaceState;
  placement: PlacementRef;
  dsnEnc: Bytes;
  dataKeyWrapped: Bytes | null;
  logKeyWrapped: Bytes | null;
  timeZone: string;
  limits: Limits;
  overSince: string | null;
  retention: RetentionMeta;
  /** Full months of history kept live besides the current one: 24 unless the admin chose another from 13 to 60. */
  keepMonths: number;
  movedToUrl: string | null;
  /** When it entered its current state. */
  stateSince: string;
  createdAt: string;
  /**
   * The organisation this kitchen shares its totals with, when it does. Read with the kitchen, in the one
   * query that finds it, so a kitchen that shares nothing costs nothing extra and one that does is not asked about
   * again on every request.
   */
  organisationName?: string | null;
}

// pg hands back Buffers that may share memory; WebCrypto wants plain copies.
const bytes = (b: Uint8Array | null | undefined): Bytes | null => (b ? Uint8Array.from(b) : null);

const toWorkspace = (r: R): WorkspaceRow => ({
  id: r.id,
  slug: r.slug,
  displayName: r.display_name,
  state: r.state,
  placement: r.placement,
  dsnEnc: must(bytes(r.dsn_enc)),
  dataKeyWrapped: bytes(r.data_key_wrapped),
  logKeyWrapped: bytes(r.log_key_wrapped),
  timeZone: r.time_zone,
  limits: r.limits,
  overSince: r.over_since ?? null,
  retention: toRetention(r.retention),
  keepMonths: r.keep_months ?? 24,
  movedToUrl: r.moved_to_url ?? null,
  stateSince: r.state_since,
  createdAt: r.created_at,
  organisationName: r.organisation_name ?? null,
});

export type ArchiveOfferState = "OFFERED" | "CONFIRMED" | "PURGING" | "DONE" | "EXPIRED";

/** One hand-over of older months, from the download of the backup to the removal. Carries no name and no content. */
export interface ArchiveOfferRow {
  id: string;
  workspaceId: string;
  /** The last month to go, as `YYYY-MM`. */
  throughMonth: string;
  keepMonths: number;
  state: ArchiveOfferState;
  bundleDigest: string;
  sliceHash: string;
  priorDigest: string | null;
  counts: Record<string, number>;
  offeredBy: string | null;
  offeredAt: string;
  expiresAt: string;
  confirmedAt: string | null;
  stateSince: string;
}

const toOffer = (r: R): ArchiveOfferRow => ({
  id: r.id,
  workspaceId: r.workspace_id,
  throughMonth: String(r.through_month).slice(0, 7),
  keepMonths: r.keep_months,
  state: r.state,
  bundleDigest: String(r.bundle_digest).trim(),
  sliceHash: String(r.slice_hash).trim(),
  priorDigest: r.prior_digest ? String(r.prior_digest).trim() : null,
  counts: r.counts,
  offeredBy: r.offered_by ?? null,
  offeredAt: r.offered_at,
  expiresAt: r.expires_at,
  confirmedAt: r.confirmed_at ?? null,
  stateSince: r.state_since,
});

export interface AgentKeyRow {
  id: string;
  accountId: string;
  workspaceId: string;
  role: Role;
  name: string;
  scopes: AgentScope[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const toAgentKey = (r: R): AgentKeyRow => ({
  id: r.id,
  accountId: r.account_id,
  workspaceId: r.workspace_id,
  role: r.role,
  name: r.name,
  scopes: r.scopes,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  lastUsedAt: r.last_used_at ?? null,
  revokedAt: r.revoked_at ?? null,
});

export interface OauthClientRow {
  id: string;
  name: string;
  redirectUris: string[];
}

export interface OauthGrantRow {
  id: string;
  clientId: string;
  clientName: string;
  accountId: string;
  workspaceId: string;
  role: Role;
  permissions: string[];
  resource: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const toGrant = (r: R): OauthGrantRow => ({
  id: r.id,
  clientId: r.client_id,
  clientName: r.client_name,
  accountId: r.account_id,
  workspaceId: r.workspace_id,
  role: r.role,
  permissions: r.permissions,
  resource: r.resource,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at ?? null,
  revokedAt: r.revoked_at ?? null,
});

/** A grant with the name of its client, which a list and a check both want. */
const GRANT_WITH_CLIENT = `SELECT g.*, c.name AS client_name FROM oauth_grant g JOIN oauth_client c ON c.id = g.client_id`;

const WITH_ORGANISATION = `SELECT w.*, o.name AS organisation_name FROM workspace w
  LEFT JOIN organisation_kitchen k ON k.workspace_id = w.id
  LEFT JOIN organisation o ON o.id = k.organisation_id`;

/** What a new workspace must still fit under, checked together with the insert. Null: no limit. */
export interface Admission {
  capacity: number | null;
  perAccount: number | null;
}

export interface SignupRequest {
  email: string;
  requestedAt: string | null;
  approvedAt: string | null;
  /** The email of the operator who approved it. */
  approvedBy: string | null;
}

export interface Wrapped {
  dsnEnc: Bytes;
  dataKeyWrapped: Bytes;
  logKeyWrapped: Bytes;
}

/** All queries on the control database. Holds no business rules; those live in the callers. */
export class ControlRepo {
  /**
   * `now` is the program's clock, not the database's: the times stored here are compared
   * with times the program computes, so both must come from the one clock.
   */
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private stamp = (): string => this.now().toISOString();

  private one<T = R>(sql: string, values: unknown[] = []): Promise<T | undefined> {
    return this.db.tx(async (tx) => (await tx.query<R>(sql, values))[0] as T | undefined);
  }
  private many<T = R>(sql: string, values: unknown[] = []): Promise<T[]> {
    return this.db.tx(async (tx) => (await tx.query<R>(sql, values)) as T[]);
  }

  // --- accounts ------------------------------------------------------------

  /**
   * The account for someone who has just signed in, made if there is none.
   *
   * An account is one email, however the person got in: the same verified email from another identity provider
   * (the instance was pointed at a new one, or at the development sign-in and back) is the same account, so the
   * kitchens it belongs to are not lost. Which provider it is signed in through follows the last one used.
   * A person whose email at their provider has become someone else's here is refused, and told why.
   */
  async upsertAccount(a: {
    issuer: string;
    sub: string;
    email: string;
    name: string | null;
  }): Promise<AccountRow> {
    const email = a.email.trim().toLowerCase();
    const columns = "id, email, display_name";
    const row = (r: R) => ({ id: r.id, email: r.email, displayName: r.display_name });
    // Two sign-ins of one new person at once both find nobody and both try to make them; one of them loses
    // to the unique index, and on the next try finds what the other made.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.tx(async (tx) => {
          const known = await tx.query<R>(
            `UPDATE account SET email = $3, display_name = coalesce($4, display_name), last_login_at = now()
             WHERE idp_issuer = $1 AND idp_sub = $2 RETURNING ${columns}`,
            [a.issuer, a.sub, email, a.name],
          );
          if (known[0]) return row(known[0]);
          const sameEmail = await tx.query<R>(
            `UPDATE account SET idp_issuer = $1, idp_sub = $2, display_name = coalesce($4, display_name), last_login_at = now()
             WHERE email = $3 RETURNING ${columns}`,
            [a.issuer, a.sub, email, a.name],
          );
          if (sameEmail[0]) return row(sameEmail[0]);
          const made = await tx.query<R>(
            `INSERT INTO account (idp_issuer, idp_sub, email, display_name, last_login_at)
             VALUES ($1, $2, $3, $4, now()) RETURNING ${columns}`,
            [a.issuer, a.sub, email, a.name],
          );
          return row(must(made[0]));
        });
      } catch (e) {
        if ((e as { code?: string }).code !== "23505") throw e;
        if (attempt >= 3)
          throw new ApiError(
            409,
            "conflict",
            "That email address already belongs to another account here. Ask whoever runs this service.",
          );
      }
    }
  }

  async account(id: string): Promise<AccountRow | undefined> {
    const r = await this.one<R>("SELECT id, email, display_name FROM account WHERE id = $1", [id]);
    return r && { id: r.id, email: r.email, displayName: r.display_name };
  }

  async accountByEmail(email: string): Promise<AccountRow | undefined> {
    const r = await this.one<R>("SELECT id, email, display_name FROM account WHERE email = $1", [
      email.toLowerCase(),
    ]);
    return r && { id: r.id, email: r.email, displayName: r.display_name };
  }

  // --- workspaces ----------------------------------------------------------

  /**
   * Adds a workspace. With `admission`, the places left and the account's own count are checked in the same
   * transaction as the insert, under a lock that every such insert takes, so any number of creations at once
   * cannot together pass either limit: the checks made before a database is provisioned are only to fail early.
   * Returns why it was not added, or `ok`.
   */
  async insertWorkspace(
    w: Omit<
      WorkspaceRow,
      "createdAt" | "overSince" | "retention" | "keepMonths" | "movedToUrl" | "stateSince" | "state"
    > & {
      createdBy: string | null;
    },
    admission?: Admission,
  ): Promise<"ok" | "full" | "account_limit"> {
    return this.db.tx(async (tx) => {
      if (admission) {
        await tx.query("SELECT pg_advisory_xact_lock(hashtext('alimentation:admit-workspace'))");
        if (admission.capacity !== null) {
          const [n] = await tx.query<R>(
            `SELECT count(*)::int AS n FROM workspace WHERE state <> 'WIPING'`,
          );
          if (Number(n?.n) >= admission.capacity) return "full";
        }
        if (admission.perAccount !== null && w.createdBy) {
          const [n] = await tx.query<R>(
            `SELECT count(*)::int AS n FROM workspace WHERE created_by = $1 AND state <> 'WIPING'`,
            [w.createdBy],
          );
          if (Number(n?.n) >= admission.perAccount) return "account_limit";
        }
      }
      await tx.query(
        `INSERT INTO workspace (id, slug, display_name, placement, dsn_enc, data_key_wrapped, log_key_wrapped, time_zone, limits, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          w.id,
          w.slug,
          w.displayName,
          JSON.stringify(w.placement),
          Buffer.from(w.dsnEnc),
          Buffer.from(must(w.dataKeyWrapped)),
          Buffer.from(must(w.logKeyWrapped)),
          w.timeZone,
          JSON.stringify(w.limits),
          w.createdBy,
        ],
      );
      return "ok";
    });
  }

  async deleteWorkspaceRow(id: string): Promise<void> {
    await this.many("DELETE FROM workspace WHERE id = $1", [id]);
  }

  async workspaceBySlug(slug: string): Promise<WorkspaceRow | undefined> {
    const r = await this.one<R>(`${WITH_ORGANISATION} WHERE w.slug = $1`, [slug]);
    return r && toWorkspace(r);
  }

  async workspaceById(id: string): Promise<WorkspaceRow | undefined> {
    const r = await this.one<R>(`${WITH_ORGANISATION} WHERE w.id = $1`, [id]);
    return r && toWorkspace(r);
  }

  /** Kitchens this account made and that have not been wiped: what the limit per account counts. */
  async countWorkspacesCreatedBy(accountId: string): Promise<number> {
    return Number(
      must(
        await this.one<R>(
          `SELECT count(*)::int AS n FROM workspace WHERE created_by = $1 AND state <> 'WIPING'`,
          [accountId],
        ),
      ).n,
    );
  }

  async countWorkspaces(): Promise<number> {
    return Number(
      must(await this.one<R>(`SELECT count(*)::int AS n FROM workspace WHERE state <> 'WIPING'`)).n,
    );
  }

  async allWorkspaces(): Promise<WorkspaceRow[]> {
    return (await this.many<R>("SELECT * FROM workspace ORDER BY created_at")).map(toWorkspace);
  }

  async workspacesOf(accountId: string): Promise<{ workspace: WorkspaceRow; roles: Role[] }[]> {
    const rows = await this.many<R>(
      `SELECT w.*, array_agg(m.role ORDER BY m.role) AS roles
         FROM workspace w JOIN membership m ON m.workspace_id = w.id
        WHERE m.account_id = $1 GROUP BY w.id ORDER BY w.created_at`,
      [accountId],
    );
    return rows.map((r) => ({ workspace: toWorkspace(r), roles: r.roles as Role[] }));
  }

  async setState(id: string, state: WorkspaceState): Promise<void> {
    await this.many("UPDATE workspace SET state = $2, state_since = $3 WHERE id = $1", [
      id,
      state,
      this.stamp(),
    ]);
  }

  /** Takes the move lock: true for the one caller that finds the workspace active. */
  async beginMove(id: string): Promise<boolean> {
    return (
      (
        await this.many(
          `UPDATE workspace SET state = 'MIGRATING', state_since = $2 WHERE id = $1 AND state = 'ACTIVE' RETURNING id`,
          [id, this.stamp()],
        )
      ).length === 1
    );
  }

  /** Workspaces that have been mid-move since before `cutoff`: the move stopped without finishing. */
  async stuckMoving(cutoff: Date): Promise<WorkspaceRow[]> {
    return (
      await this.many<R>(`SELECT * FROM workspace WHERE state = 'MIGRATING' AND state_since < $1`, [
        cutoff.toISOString(),
      ])
    ).map(toWorkspace);
  }

  async setKeepMonths(id: string, months: number): Promise<void> {
    await this.many("UPDATE workspace SET keep_months = $2 WHERE id = $1", [id, months]);
  }

  // --- handing older months over ---------------------------------------------------------------

  /** Takes the archive lock: true for the one caller that finds the workspace active. Move and wipe refuse while it is held. */
  async beginArchive(id: string): Promise<boolean> {
    return (
      (
        await this.many(
          `UPDATE workspace SET state = 'ARCHIVING', state_since = $2 WHERE id = $1 AND state = 'ACTIVE' RETURNING id`,
          [id, this.stamp()],
        )
      ).length === 1
    );
  }

  /** Lets go of the archive lock. Does nothing to a workspace that is in any other state. */
  async endArchive(id: string): Promise<void> {
    await this.many(
      `UPDATE workspace SET state = 'ACTIVE', state_since = $2 WHERE id = $1 AND state = 'ARCHIVING'`,
      [id, this.stamp()],
    );
  }

  /** Workspaces that have been archiving since before `cutoff`: the purge stopped without finishing. */
  async stuckArchiving(cutoff: Date): Promise<WorkspaceRow[]> {
    return (
      await this.many<R>(`SELECT * FROM workspace WHERE state = 'ARCHIVING' AND state_since < $1`, [
        cutoff.toISOString(),
      ])
    ).map(toWorkspace);
  }

  async createOffer(o: {
    workspaceId: string;
    throughMonth: string;
    keepMonths: number;
    bundleDigest: string;
    sliceHash: string;
    priorDigest: string | null;
    counts: Record<string, number>;
    offeredBy: string;
    expiresAt: Date;
  }): Promise<ArchiveOfferRow | "exists"> {
    try {
      const r = await this.one<R>(
        `INSERT INTO archive_offer (workspace_id, through_month, keep_months, bundle_digest, slice_hash, prior_digest, counts, offered_by, offered_at, expires_at, state_since)
         VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $9) RETURNING *`,
        [
          o.workspaceId,
          `${o.throughMonth}-01`,
          o.keepMonths,
          o.bundleDigest,
          o.sliceHash,
          o.priorDigest,
          JSON.stringify(o.counts),
          o.offeredBy,
          this.stamp(),
          o.expiresAt.toISOString(),
        ],
      );
      return toOffer(must(r));
    } catch (e) {
      if ((e as { code?: string }).code === "23505") return "exists";
      throw e;
    }
  }

  async offerById(id: string): Promise<ArchiveOfferRow | undefined> {
    const r = await this.one<R>(`SELECT * FROM archive_offer WHERE id = $1`, [id]);
    return r && toOffer(r);
  }

  /** The offer that is live for a workspace (offered, confirmed or purging), if any. */
  async liveOffer(workspaceId: string): Promise<ArchiveOfferRow | undefined> {
    const r = await this.one<R>(
      `SELECT * FROM archive_offer WHERE workspace_id = $1 AND state IN ('OFFERED', 'CONFIRMED', 'PURGING')`,
      [workspaceId],
    );
    return r && toOffer(r);
  }

  /** The most recent offer that is not live, for what the screen says about the last hand-over. */
  async lastOffer(workspaceId: string): Promise<ArchiveOfferRow | undefined> {
    const r = await this.one<R>(
      `SELECT * FROM archive_offer WHERE workspace_id = $1 AND state IN ('DONE', 'EXPIRED') ORDER BY offered_at DESC LIMIT 1`,
      [workspaceId],
    );
    return r && toOffer(r);
  }

  /**
   * Moves an offer from one of the states in `from` to `to`, in one statement, so that of two callers only
   * one wins. True for the winner.
   */
  async moveOffer(
    id: string,
    from: ArchiveOfferState[],
    to: ArchiveOfferState,
    by: { confirmedBy?: string } = {},
  ): Promise<boolean> {
    return (
      (
        await this.many(
          `UPDATE archive_offer SET state = $3, state_since = $4,
                  confirmed_by = coalesce($5::uuid, confirmed_by),
                  confirmed_at = CASE WHEN $5::uuid IS NULL THEN confirmed_at ELSE $4::timestamptz END
            WHERE id = $1 AND state = ANY($2::text[]) RETURNING id`,
          [id, from, to, this.stamp(), by.confirmedBy ?? null],
        )
      ).length === 1
    );
  }

  /** Offers that ran out of time without being used. */
  async expireOffers(now: Date): Promise<number> {
    return (
      await this.many(
        `UPDATE archive_offer SET state = 'EXPIRED', state_since = $1
          WHERE state IN ('OFFERED', 'CONFIRMED') AND expires_at <= $1 RETURNING 1`,
        [now.toISOString()],
      )
    ).length;
  }

  async offersPurging(): Promise<ArchiveOfferRow[]> {
    return (await this.many<R>(`SELECT * FROM archive_offer WHERE state = 'PURGING'`)).map(toOffer);
  }

  async insertArchiveReceipt(r: {
    workspaceId: string;
    throughMonth: string;
    bundleDigest: string;
    counts: Record<string, number>;
  }): Promise<void> {
    await this.many(
      `INSERT INTO archive_receipt (workspace_id, through_month, bundle_digest, counts) VALUES ($1, $2::date, $3, $4)
       ON CONFLICT DO NOTHING`,
      [r.workspaceId, `${r.throughMonth}-01`, r.bundleDigest, JSON.stringify(r.counts)],
    );
  }

  async archiveReceipts(
    workspaceId: string,
  ): Promise<
    { throughMonth: string; bundleDigest: string; counts: Record<string, number>; doneAt: string }[]
  > {
    return (
      await this.many<R>(
        `SELECT through_month, bundle_digest, counts, done_at FROM archive_receipt WHERE workspace_id = $1 ORDER BY through_month`,
        [workspaceId],
      )
    ).map((r) => ({
      throughMonth: String(r.through_month).slice(0, 7),
      bundleDigest: r.bundle_digest,
      counts: r.counts,
      doneAt: r.done_at,
    }));
  }

  /** Merges what the daily look found into the workspace's retention metadata. */
  async setRetention(id: string, patch: Partial<RetentionMeta>): Promise<void> {
    await this.many("UPDATE workspace SET retention = retention || $2::jsonb WHERE id = $1", [
      id,
      JSON.stringify(patch),
    ]);
  }

  /** Every offer of a workspace that has not ended, newest first. */
  async openOffers(workspaceId: string): Promise<ArchiveOfferRow[]> {
    return (
      await this.many<R>(
        `SELECT * FROM archive_offer WHERE workspace_id = $1 AND state IN ('OFFERED', 'CONFIRMED', 'PURGING') ORDER BY offered_at DESC`,
        [workspaceId],
      )
    ).map(toOffer);
  }

  /** Active kitchens whose older months have not been looked at on `day` (a `YYYY-MM-DD` date). */
  async awaitingRetentionScan(day: string): Promise<WorkspaceRow[]> {
    return (
      await this.many<R>(
        `SELECT * FROM workspace WHERE state = 'ACTIVE' AND coalesce(retention->>'scannedOn', '') <> $1 ORDER BY created_at`,
        [day],
      )
    ).map(toWorkspace);
  }

  async setOverSince(id: string, date: string | null): Promise<void> {
    await this.many("UPDATE workspace SET over_since = $2 WHERE id = $1", [id, date]);
  }

  /** The kitchen's time zone, as its own database holds it, kept here too so a request knows the day before it opens the kitchen. */
  async setTimeZone(id: string, timeZone: string): Promise<void> {
    await this.many("UPDATE workspace SET time_zone = $2 WHERE id = $1", [id, timeZone]);
  }

  async setLimits(id: string, limits: Limits): Promise<void> {
    await this.many("UPDATE workspace SET limits = $2 WHERE id = $1", [id, JSON.stringify(limits)]);
  }

  // --- who may make a kitchen --------------------------------------------

  private static toSignup = (r: R): SignupRequest => ({
    email: r.email,
    requestedAt: r.requested_at ?? null,
    approvedAt: r.approved_at ?? null,
    approvedBy: r.approved_by_email ?? null,
  });

  async signupRequest(email: string): Promise<SignupRequest | undefined> {
    const r = await this.one<R>(
      `SELECT s.*, a.email AS approved_by_email FROM signup_request s
         LEFT JOIN account a ON a.id = s.approved_by WHERE s.email = $1`,
      [email.trim().toLowerCase()],
    );
    return r && ControlRepo.toSignup(r);
  }

  async isSignupApproved(email: string): Promise<boolean> {
    return !!(await this.one(
      "SELECT 1 FROM signup_request WHERE email = $1 AND approved_at IS NOT NULL",
      [email.trim().toLowerCase()],
    ));
  }

  async countWaiting(): Promise<number> {
    return Number(
      must(
        await this.one<R>(
          "SELECT count(*)::int AS n FROM signup_request WHERE approved_at IS NULL",
        ),
      ).n,
    );
  }

  /** Asks for a place. Asking again changes nothing; the row (and whether it is approved) is returned as it is. */
  async askForPlace(email: string): Promise<SignupRequest> {
    const e = email.trim().toLowerCase();
    await this.many(
      `INSERT INTO signup_request (email, requested_at) VALUES ($1, $2)
       ON CONFLICT (email) DO UPDATE SET requested_at = coalesce(signup_request.requested_at, excluded.requested_at)`,
      [e, this.stamp()],
    );
    return must(await this.signupRequest(e));
  }

  /** Approves an email, whether or not it has asked. Approving again keeps the first approval. */
  async approveSignup(email: string, byAccount: string): Promise<SignupRequest> {
    const e = email.trim().toLowerCase();
    await this.many(
      `INSERT INTO signup_request (email, approved_at, approved_by) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET
         approved_at = coalesce(signup_request.approved_at, excluded.approved_at),
         approved_by = CASE WHEN signup_request.approved_at IS NULL THEN excluded.approved_by ELSE signup_request.approved_by END`,
      [e, this.stamp(), byAccount],
    );
    return must(await this.signupRequest(e));
  }

  /** Waiting first, oldest first; then the approved, newest first. */
  async signupRequests(limit = 500): Promise<SignupRequest[]> {
    return (
      await this.many<R>(
        `SELECT s.*, a.email AS approved_by_email FROM signup_request s
           LEFT JOIN account a ON a.id = s.approved_by
          ORDER BY (s.approved_at IS NULL) DESC, CASE WHEN s.approved_at IS NULL THEN s.requested_at END ASC, s.approved_at DESC, s.email
          LIMIT $1`,
        [limit],
      )
    ).map(ControlRepo.toSignup);
  }

  // --- organisations ------------------------------------------------------

  async createOrganisation(accountId: string, name: string): Promise<{ id: string; name: string }> {
    return this.db.tx(async (tx) => {
      const [made] = await tx.query<R>(
        `INSERT INTO organisation (name, created_by) VALUES ($1, $2) RETURNING id, name`,
        [name.trim(), accountId],
      );
      await tx.query(
        `INSERT INTO organisation_member (organisation_id, account_id) VALUES ($1, $2)`,
        [must(made).id, accountId],
      );
      return { id: must(made).id as string, name: must(made).name as string };
    });
  }

  async organisationsOf(
    accountId: string,
  ): Promise<{ id: string; name: string; kitchens: number }[]> {
    const rows = await this.many<R>(
      `SELECT o.id, o.name, (SELECT count(*)::int FROM organisation_kitchen k WHERE k.organisation_id = o.id) AS kitchens
         FROM organisation o JOIN organisation_member m ON m.organisation_id = o.id
        WHERE m.account_id = $1 ORDER BY o.created_at`,
      [accountId],
    );
    return rows.map((r) => ({ id: r.id, name: r.name, kitchens: r.kitchens }));
  }

  async organisation(id: string): Promise<{ id: string; name: string } | undefined> {
    const r = await this.one<R>("SELECT id, name FROM organisation WHERE id = $1", [id]);
    return r && { id: r.id, name: r.name };
  }

  async isOrganisationMember(organisationId: string, accountId: string): Promise<boolean> {
    return !!(await this.one(
      "SELECT 1 FROM organisation_member WHERE organisation_id = $1 AND account_id = $2",
      [organisationId, accountId],
    ));
  }

  async organisationMembers(
    organisationId: string,
  ): Promise<{ accountId: string; email: string; name: string | null }[]> {
    const rows = await this.many<R>(
      `SELECT a.id, a.email, a.display_name FROM organisation_member m JOIN account a ON a.id = m.account_id
        WHERE m.organisation_id = $1 ORDER BY m.created_at, a.email`,
      [organisationId],
    );
    return rows.map((r) => ({ accountId: r.id, email: r.email, name: r.display_name ?? null }));
  }

  /** Makes the one link that joins this head office; the one before it, if it was still out, no longer works. */
  async createOrganisationInvite(i: {
    organisationId: string;
    tokenHash: Uint8Array;
    expiresAt: Date;
    createdBy: string;
  }): Promise<void> {
    await this.many(
      `INSERT INTO organisation_invite (organisation_id, token_hash, expires_at, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (organisation_id) DO UPDATE
          SET token_hash = $2, expires_at = $3, created_by = $4, created_at = $5`,
      [
        i.organisationId,
        Buffer.from(i.tokenHash),
        i.expiresAt.toISOString(),
        i.createdBy,
        this.stamp(),
      ],
    );
  }

  /** The organisation a link still joins, if it does. */
  async organisationInvited(
    tokenHash: Uint8Array,
  ): Promise<{ id: string; name: string } | undefined> {
    const r = await this.one<R>(
      `SELECT o.id, o.name FROM organisation_invite i JOIN organisation o ON o.id = i.organisation_id
        WHERE i.token_hash = $1 AND i.expires_at > $2`,
      [Buffer.from(tokenHash), this.stamp()],
    );
    return r && { id: r.id, name: r.name };
  }

  /** Joins the head office and uses the link up, together. False when somebody else used it first, or it has ended. */
  async acceptOrganisationInvite(tokenHash: Uint8Array, accountId: string): Promise<boolean> {
    return this.db.tx(async (tx) => {
      const [i] = await tx.query<R>(
        "DELETE FROM organisation_invite WHERE token_hash = $1 AND expires_at > $2 RETURNING organisation_id",
        [Buffer.from(tokenHash), this.stamp()],
      );
      if (!i) return false;
      await tx.query(
        `INSERT INTO organisation_member (organisation_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [i.organisation_id, accountId],
      );
      return true;
    });
  }

  /** Every organisation, with how many people are in its head office and how many kitchens share with it. */
  async allOrganisations(): Promise<
    { id: string; name: string; createdAt: string; members: number; kitchens: number }[]
  > {
    const rows = await this.many<R>(
      `SELECT o.id, o.name, o.created_at,
              (SELECT count(*)::int FROM organisation_member m WHERE m.organisation_id = o.id) AS members,
              (SELECT count(*)::int FROM organisation_kitchen k WHERE k.organisation_id = o.id) AS kitchens
         FROM organisation o ORDER BY o.created_at`,
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      members: r.members,
      kitchens: r.kitchens,
    }));
  }

  /** Ends an organisation: its head office and its sharing go with it, and no kitchen is touched. */
  async deleteOrganisation(organisationId: string): Promise<void> {
    await this.many("DELETE FROM organisation WHERE id = $1", [organisationId]);
  }

  /** False, and nothing removed, when this is the last member: an organisation is never left with no head office. */
  async removeOrganisationMember(organisationId: string, accountId: string): Promise<boolean> {
    return this.db.tx(async (tx) => {
      await tx.query("SELECT id FROM organisation WHERE id = $1 FOR UPDATE", [organisationId]);
      const [n] = await tx.query<R>(
        "SELECT count(*)::int AS n FROM organisation_member WHERE organisation_id = $1",
        [organisationId],
      );
      if ((n?.n ?? 0) <= 1) return false;
      await tx.query(
        "DELETE FROM organisation_member WHERE organisation_id = $1 AND account_id = $2",
        [organisationId, accountId],
      );
      // They may have kept a link: one that is out goes too, so that leaving is leaving.
      await tx.query("DELETE FROM organisation_invite WHERE organisation_id = $1", [
        organisationId,
      ]);
      return true;
    });
  }

  async organisationKitchens(organisationId: string): Promise<WorkspaceRow[]> {
    return (
      await this.many<R>(
        `SELECT w.* FROM organisation_kitchen k JOIN workspace w ON w.id = k.workspace_id
          WHERE k.organisation_id = $1 AND w.state <> 'WIPING' ORDER BY w.display_name, w.slug`,
        [organisationId],
      )
    ).map(toWorkspace);
  }

  /** Makes a kitchen share its totals with an organisation: `other` when it already shares them with another one. */
  async attachKitchen(
    workspaceId: string,
    organisationId: string,
    byAccount: string,
  ): Promise<"attached" | "already" | "other"> {
    return this.db.tx(async (tx) => {
      const made = await tx.query(
        `INSERT INTO organisation_kitchen (workspace_id, organisation_id, added_by) VALUES ($1, $2, $3)
         ON CONFLICT (workspace_id) DO NOTHING RETURNING workspace_id`,
        [workspaceId, organisationId, byAccount],
      );
      if (made.length > 0) return "attached";
      const [now] = await tx.query<R>(
        "SELECT organisation_id FROM organisation_kitchen WHERE workspace_id = $1",
        [workspaceId],
      );
      return now?.organisation_id === organisationId ? "already" : "other";
    });
  }

  /** Ends the sharing. With an organisation named, only if it is that one that the kitchen shares with. */
  async detachKitchen(workspaceId: string, organisationId?: string): Promise<boolean> {
    return (
      (
        await this.many(
          `DELETE FROM organisation_kitchen WHERE workspace_id = $1 AND ($2::uuid IS NULL OR organisation_id = $2) RETURNING workspace_id`,
          [workspaceId, organisationId ?? null],
        )
      ).length === 1
    );
  }

  async organisationOfWorkspace(
    workspaceId: string,
  ): Promise<{ id: string; name: string } | undefined> {
    const r = await this.one<R>(
      `SELECT o.id, o.name FROM organisation_kitchen k JOIN organisation o ON o.id = k.organisation_id WHERE k.workspace_id = $1`,
      [workspaceId],
    );
    return r && { id: r.id, name: r.name };
  }

  // --- keys for AI agents -----------------------------------------------------

  async createAgentKey(k: {
    accountId: string;
    workspaceId: string;
    role: Role;
    name: string;
    scopes: AgentScope[];
    tokenHash: Bytes;
    expiresAt: Date;
  }): Promise<AgentKeyRow> {
    const r = await this.one<R>(
      `INSERT INTO agent_key (account_id, workspace_id, role, name, scopes, token_hash, created_at, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        k.accountId,
        k.workspaceId,
        k.role,
        k.name,
        k.scopes,
        k.tokenHash,
        this.stamp(),
        k.expiresAt.toISOString(),
      ],
    );
    return toAgentKey(must(r));
  }

  /** The key a token is for, and the account it acts for, if the token is one that is still good. */
  async agentKeyByHash(
    hash: Bytes,
  ): Promise<(AgentKeyRow & { email: string; displayName: string | null }) | undefined> {
    const r = await this.one<R>(
      `SELECT k.*, a.email, a.display_name FROM agent_key k JOIN account a ON a.id = k.account_id
        WHERE k.token_hash = $1 AND k.revoked_at IS NULL AND k.expires_at > $2`,
      [hash, this.stamp()],
    );
    return r && { ...toAgentKey(r), email: r.email, displayName: r.display_name ?? null };
  }

  /** Says when a key was last used, at most once in five minutes: a read that wrote every time would cost more than it tells. */
  async touchAgentKey(id: string): Promise<void> {
    await this.many(
      `UPDATE agent_key SET last_used_at = $2 WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < $3)`,
      [id, this.stamp(), new Date(this.now().getTime() - 5 * 60_000).toISOString()],
    );
  }

  async agentKeysOf(accountId: string, workspaceId: string): Promise<AgentKeyRow[]> {
    return (
      await this.many<R>(
        `SELECT * FROM agent_key WHERE account_id = $1 AND workspace_id = $2 ORDER BY created_at DESC`,
        [accountId, workspaceId],
      )
    ).map(toAgentKey);
  }

  async agentKeysIn(workspaceId: string): Promise<(AgentKeyRow & { ownerEmail: string })[]> {
    return (
      await this.many<R>(
        `SELECT k.*, a.email FROM agent_key k JOIN account a ON a.id = k.account_id
          WHERE k.workspace_id = $1 ORDER BY k.created_at DESC`,
        [workspaceId],
      )
    ).map((r) => ({ ...toAgentKey(r), ownerEmail: r.email }));
  }

  async countActiveAgentKeys(accountId: string, workspaceId: string): Promise<number> {
    return Number(
      must(
        await this.one<R>(
          `SELECT count(*)::int AS n FROM agent_key
            WHERE account_id = $1 AND workspace_id = $2 AND revoked_at IS NULL AND expires_at > $3`,
          [accountId, workspaceId, this.stamp()],
        ),
      ).n,
    );
  }

  /** Ends a key. With an account named, only if it is that account's. */
  async revokeAgentKey(id: string, workspaceId: string, accountId?: string): Promise<boolean> {
    return (
      (
        await this.many(
          `UPDATE agent_key SET revoked_at = $3 WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL
             AND ($4::uuid IS NULL OR account_id = $4) RETURNING id`,
          [id, workspaceId, this.stamp(), accountId ?? null],
        )
      ).length === 1
    );
  }

  // --- apps connected through OAuth -------------------------------------------

  /** Takes away what has run out: registrations nobody used, codes and tokens past their time. */
  async sweepOauth(): Promise<void> {
    const now = this.stamp();
    await this.db.tx(async (tx) => {
      await tx.query(`DELETE FROM oauth_client WHERE expires_at IS NOT NULL AND expires_at < $1`, [
        now,
      ]);
      await tx.query(`DELETE FROM oauth_code WHERE expires_at < $1`, [now]);
      await tx.query(`DELETE FROM oauth_token WHERE expires_at < $1`, [now]);
    });
  }

  async countUnusedOauthClients(): Promise<number> {
    return Number(
      must(
        await this.one<R>(
          `SELECT count(*)::int AS n FROM oauth_client WHERE expires_at IS NOT NULL AND expires_at > $1`,
          [this.stamp()],
        ),
      ).n,
    );
  }

  async createOauthClient(c: {
    name: string;
    redirectUris: string[];
    expiresAt: Date;
  }): Promise<OauthClientRow & { createdAt: string }> {
    const r = must(
      await this.one<R>(
        `INSERT INTO oauth_client (name, redirect_uris, created_at, expires_at) VALUES ($1,$2,$3,$4) RETURNING *`,
        [c.name, c.redirectUris, this.stamp(), c.expiresAt.toISOString()],
      ),
    );
    return { id: r.id, name: r.name, redirectUris: r.redirect_uris, createdAt: r.created_at };
  }

  /** The client, if there is one and its registration has not run out unused. */
  async oauthClient(id: string): Promise<OauthClientRow | undefined> {
    const r = await this.one<R>(
      `SELECT * FROM oauth_client WHERE id = $1 AND (expires_at IS NULL OR expires_at > $2)`,
      [id, this.stamp()],
    );
    return r && { id: r.id, name: r.name, redirectUris: r.redirect_uris };
  }

  /** The client made from this document address, if a person has let it in before. */
  async oauthClientByUrl(url: string): Promise<OauthClientRow | undefined> {
    const r = await this.one<R>(`SELECT * FROM oauth_client WHERE metadata_url = $1`, [url]);
    return r && { id: r.id, name: r.name, redirectUris: r.redirect_uris };
  }

  /** Keeps what a client's document said when a person lets it in: its name and addresses as they are now. */
  async keepOauthClientFromDocument(c: {
    url: string;
    name: string;
    redirectUris: string[];
  }): Promise<OauthClientRow> {
    const r = must(
      await this.one<R>(
        `INSERT INTO oauth_client (metadata_url, name, redirect_uris, created_at) VALUES ($1,$2,$3,$4)
         ON CONFLICT (metadata_url) DO UPDATE SET name = excluded.name, redirect_uris = excluded.redirect_uris
         RETURNING *`,
        [c.url, c.name, c.redirectUris, this.stamp()],
      ),
    );
    return { id: r.id, name: r.name, redirectUris: r.redirect_uris };
  }

  /** A person said yes to this client: its registration no longer runs out. */
  async keepOauthClient(id: string): Promise<void> {
    await this.many(`UPDATE oauth_client SET expires_at = NULL WHERE id = $1`, [id]);
  }

  async createOauthCode(c: {
    codeHash: Bytes;
    clientId: string;
    accountId: string;
    workspaceId: string;
    role: Role;
    permissions: string[];
    resource: string;
    redirectUri: string;
    codeChallenge: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.many(
      `INSERT INTO oauth_code (code_hash, client_id, account_id, workspace_id, role, permissions, resource,
         redirect_uri, code_challenge, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        c.codeHash,
        c.clientId,
        c.accountId,
        c.workspaceId,
        c.role,
        c.permissions,
        c.resource,
        c.redirectUri,
        c.codeChallenge,
        c.expiresAt.toISOString(),
      ],
    );
  }

  /**
   * Uses a code, once: the code's content and the grant and tokens it makes are written together, and only if
   * nobody used the code first. A code used before, even a minute ago, says "reused" with the grant it made, which
   * the caller revokes. A code past its time, or one that was never made, says "none".
   */
  async exchangeOauthCode(
    codeHash: Bytes,
    check: (code: {
      clientId: string;
      redirectUri: string;
      codeChallenge: string;
      resource: string;
    }) => boolean | Promise<boolean>,
    tokens: { accessHash: Bytes; accessExpires: Date; refreshHash: Bytes; refreshExpires: Date },
  ): Promise<
    | { status: "ok"; grant: OauthGrantRow }
    | { status: "reused"; grantId: string | null }
    | { status: "none" | "mismatch" }
  > {
    return this.db.tx(async (tx) => {
      const taken = await tx.query<R>(
        `UPDATE oauth_code SET used_at = $2 WHERE code_hash = $1 AND used_at IS NULL AND expires_at > $2 RETURNING *`,
        [codeHash, this.stamp()],
      );
      const code = taken[0];
      if (!code) {
        const old = (
          await tx.query<R>(`SELECT used_at, grant_id FROM oauth_code WHERE code_hash = $1`, [
            codeHash,
          ])
        )[0];
        return old?.used_at
          ? { status: "reused" as const, grantId: (old.grant_id as string | null) ?? null }
          : { status: "none" as const };
      }
      const good = await check({
        clientId: code.client_id,
        redirectUri: code.redirect_uri,
        codeChallenge: code.code_challenge,
        resource: code.resource,
      });
      // The code is spent either way: a wrong try with it does not leave it to be tried again.
      if (!good) return { status: "mismatch" as const };
      const made = must(
        (
          await tx.query<R>(
            `INSERT INTO oauth_grant (client_id, account_id, workspace_id, role, permissions, resource, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [
              code.client_id,
              code.account_id,
              code.workspace_id,
              code.role,
              code.permissions,
              code.resource,
              this.stamp(),
            ],
          )
        )[0],
      );
      await tx.query(`UPDATE oauth_code SET grant_id = $2 WHERE code_hash = $1`, [
        codeHash,
        made.id,
      ]);
      await tx.query(
        `INSERT INTO oauth_token (token_hash, grant_id, kind, created_at, expires_at) VALUES ($1,$3,'access',$5,$2), ($4,$3,'refresh',$5,$6)`,
        [
          tokens.accessHash,
          tokens.accessExpires.toISOString(),
          made.id,
          tokens.refreshHash,
          this.stamp(),
          tokens.refreshExpires.toISOString(),
        ],
      );
      const grant = must((await tx.query<R>(`${GRANT_WITH_CLIENT} WHERE g.id = $1`, [made.id]))[0]);
      return { status: "ok" as const, grant: toGrant(grant) };
    });
  }

  /**
   * Trades a refresh token for the next pair, once. A refresh token that was used before and comes again says
   * "reused" (the caller revokes the grant); one that has run out, or whose grant was revoked, says "none".
   */
  async rotateOauthRefresh(
    refreshHash: Bytes,
    clientId: string,
    next: { accessHash: Bytes; accessExpires: Date; refreshHash: Bytes; refreshExpires: Date },
  ): Promise<
    | { status: "ok"; grant: OauthGrantRow }
    | { status: "reused"; grantId: string }
    | { status: "none" }
  > {
    return this.db.tx(async (tx) => {
      const row = (
        await tx.query<R>(
          `SELECT t.grant_id, t.used_at, t.expires_at, g.revoked_at, g.client_id FROM oauth_token t
             JOIN oauth_grant g ON g.id = t.grant_id WHERE t.token_hash = $1 AND t.kind = 'refresh'`,
          [refreshHash],
        )
      )[0];
      if (!row || row.client_id !== clientId || row.revoked_at) return { status: "none" as const };
      if (row.used_at) return { status: "reused" as const, grantId: row.grant_id as string };
      if (new Date(row.expires_at) <= this.now()) return { status: "none" as const };
      const used = await tx.query<R>(
        `UPDATE oauth_token SET used_at = $2 WHERE token_hash = $1 AND used_at IS NULL RETURNING grant_id`,
        [refreshHash, this.stamp()],
      );
      // Two requests with the same token at once: only one gets the use, and the other is a reuse.
      if (!used[0]) return { status: "reused" as const, grantId: row.grant_id as string };
      await tx.query(
        `INSERT INTO oauth_token (token_hash, grant_id, kind, created_at, expires_at) VALUES ($1,$3,'access',$5,$2), ($4,$3,'refresh',$5,$6)`,
        [
          next.accessHash,
          next.accessExpires.toISOString(),
          row.grant_id,
          next.refreshHash,
          this.stamp(),
          next.refreshExpires.toISOString(),
        ],
      );
      const grant = must(
        (await tx.query<R>(`${GRANT_WITH_CLIENT} WHERE g.id = $1`, [row.grant_id]))[0],
      );
      return { status: "ok" as const, grant: toGrant(grant) };
    });
  }

  /** The grant an access token belongs to, with the account it acts for, if the token is good and the grant not revoked. */
  async oauthAccessByHash(
    hash: Bytes,
  ): Promise<(OauthGrantRow & { email: string; displayName: string | null }) | undefined> {
    const r = await this.one<R>(
      `SELECT g.*, c.name AS client_name, a.email, a.display_name FROM oauth_token t
         JOIN oauth_grant g ON g.id = t.grant_id
         JOIN oauth_client c ON c.id = g.client_id
         JOIN account a ON a.id = g.account_id
        WHERE t.token_hash = $1 AND t.kind = 'access' AND t.expires_at > $2 AND g.revoked_at IS NULL`,
      [hash, this.stamp()],
    );
    return r && { ...toGrant(r), email: r.email, displayName: r.display_name ?? null };
  }

  /** Says when a grant was last used, at most once in five minutes. */
  async touchOauthGrant(id: string): Promise<void> {
    await this.many(
      `UPDATE oauth_grant SET last_used_at = $2 WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < $3)`,
      [id, this.stamp(), new Date(this.now().getTime() - 5 * 60_000).toISOString()],
    );
  }

  async oauthGrantsOf(accountId: string, workspaceId: string): Promise<OauthGrantRow[]> {
    return (
      await this.many<R>(
        `${GRANT_WITH_CLIENT} WHERE g.account_id = $1 AND g.workspace_id = $2 ORDER BY g.created_at DESC`,
        [accountId, workspaceId],
      )
    ).map(toGrant);
  }

  async oauthGrantsIn(workspaceId: string): Promise<(OauthGrantRow & { ownerEmail: string })[]> {
    return (
      await this.many<R>(
        `SELECT g.*, c.name AS client_name, a.email FROM oauth_grant g
           JOIN oauth_client c ON c.id = g.client_id JOIN account a ON a.id = g.account_id
          WHERE g.workspace_id = $1 ORDER BY g.created_at DESC`,
        [workspaceId],
      )
    ).map((r) => ({ ...toGrant(r), ownerEmail: r.email }));
  }

  async countActiveOauthGrants(accountId: string, workspaceId: string): Promise<number> {
    return Number(
      must(
        await this.one<R>(
          `SELECT count(*)::int AS n FROM oauth_grant WHERE account_id = $1 AND workspace_id = $2 AND revoked_at IS NULL`,
          [accountId, workspaceId],
        ),
      ).n,
    );
  }

  /** Ends a grant, and with it every token it made. With a workspace or an account named, only if it is theirs. */
  async revokeOauthGrant(
    id: string,
    scope: { workspaceId?: string; accountId?: string; clientId?: string } = {},
  ): Promise<boolean> {
    return (
      (
        await this.many(
          `UPDATE oauth_grant SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL
             AND ($3::uuid IS NULL OR workspace_id = $3) AND ($4::uuid IS NULL OR account_id = $4)
             AND ($5::uuid IS NULL OR client_id = $5) RETURNING id`,
          [
            id,
            this.stamp(),
            scope.workspaceId ?? null,
            scope.accountId ?? null,
            scope.clientId ?? null,
          ],
        )
      ).length === 1
    );
  }

  /** The grant a token (access or refresh) was made for, to end it when the token is handed back. */
  async oauthGrantOfToken(hash: Bytes): Promise<{ grantId: string; clientId: string } | undefined> {
    const r = await this.one<R>(
      `SELECT t.grant_id, g.client_id FROM oauth_token t JOIN oauth_grant g ON g.id = t.grant_id WHERE t.token_hash = $1`,
      [hash],
    );
    return r && { grantId: r.grant_id, clientId: r.client_id };
  }

  // --- members and invitations -------------------------------------------

  async addMembership(
    accountId: string,
    workspaceId: string,
    personId: string,
    role: Role,
  ): Promise<void> {
    await this.many(
      `INSERT INTO membership (account_id, workspace_id, person_id, role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [accountId, workspaceId, personId, role],
    );
  }

  /**
   * Makes what an account is shown as holding in a kitchen match the roles its person holds now: the control
   * database lists a person's kitchens and roles, and the kitchen's own grants are the truth. Nothing happens for a
   * person nobody has signed in as.
   */
  async syncMemberships(
    workspaceId: string,
    personId: string,
    roles: readonly Role[],
  ): Promise<void> {
    const linked = await this.many<R>(
      "SELECT DISTINCT account_id FROM membership WHERE workspace_id = $1 AND person_id = $2",
      [workspaceId, personId],
    );
    for (const l of linked) {
      await this.many(
        "DELETE FROM membership WHERE account_id = $1 AND workspace_id = $2 AND person_id = $3 AND role <> ALL($4::text[])",
        [l.account_id, workspaceId, personId, roles],
      );
      for (const role of roles) await this.addMembership(l.account_id, workspaceId, personId, role);
    }
  }

  async rolesOf(accountId: string, workspaceId: string): Promise<Role[]> {
    const rows = await this.many<R>(
      "SELECT role FROM membership WHERE account_id = $1 AND workspace_id = $2",
      [accountId, workspaceId],
    );
    return rows.map((r) => r.role as Role);
  }

  async createInvite(i: {
    workspaceId: string;
    personId: string;
    email: string;
    tokenHash: Uint8Array;
    expiresAt: Date;
    createdBy: string;
  }): Promise<void> {
    // Only the newest link for a person works: making one takes back the ones still out, in the same transaction.
    await this.db.tx(async (tx) => {
      await tx.query(CANCEL_INVITES, [i.workspaceId, i.personId]);
      await tx.query(
        `INSERT INTO invite (workspace_id, person_id, email, token_hash, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          i.workspaceId,
          i.personId,
          i.email.toLowerCase(),
          Buffer.from(i.tokenHash),
          i.expiresAt.toISOString(),
          i.createdBy,
        ],
      );
    });
  }

  /** Takes back the links still out for a person, so none of them works. Says how many there were. */
  async cancelInvites(workspaceId: string, personId: string): Promise<number> {
    return (await this.many(CANCEL_INVITES, [workspaceId, personId])).length;
  }

  async inviteByHash(hash: Uint8Array): Promise<
    | (R & {
        workspaceId: string;
        personId: string;
        email: string;
        expiresAt: string;
        acceptedAt: string | null;
      })
    | undefined
  > {
    const r = await this.one<R>("SELECT * FROM invite WHERE token_hash = $1", [Buffer.from(hash)]);
    return (
      r && {
        ...r,
        workspaceId: r.workspace_id,
        personId: r.person_id,
        email: r.email,
        expiresAt: r.expires_at,
        acceptedAt: r.accepted_at ?? null,
      }
    );
  }

  async markInviteAccepted(id: string): Promise<void> {
    await this.many("UPDATE invite SET accepted_at = $2 WHERE id = $1", [id, this.stamp()]);
  }

  async pendingInvites(
    workspaceId: string,
  ): Promise<{ personId: string; email: string; expiresAt: string }[]> {
    const rows = await this.many<R>(
      `SELECT person_id, email, expires_at FROM invite WHERE workspace_id = $1 AND accepted_at IS NULL AND expires_at > $2`,
      [workspaceId, this.stamp()],
    );
    return rows.map((r) => ({
      personId: r.person_id,
      email: r.email,
      expiresAt: r.expires_at,
    }));
  }

  // --- moving and wiping ---------------------------------------------------

  async membersOf(workspaceId: string): Promise<{ personId: string; role: Role; email: string }[]> {
    const rows = await this.many<R>(
      `SELECT m.person_id, m.role, a.email FROM membership m JOIN account a ON a.id = m.account_id WHERE m.workspace_id = $1 ORDER BY m.created_at`,
      [workspaceId],
    );
    return rows.map((r) => ({ personId: r.person_id, role: r.role as Role, email: r.email }));
  }

  /** Which sign-in account is which person, for re-linking after the data has been copied elsewhere. */
  async membershipLinks(workspaceId: string): Promise<{ personId: string; accountId: string }[]> {
    const rows = await this.many<R>(
      `SELECT person_id, account_id FROM membership WHERE workspace_id = $1`,
      [workspaceId],
    );
    return rows.map((r) => ({
      personId: r.person_id as string,
      accountId: r.account_id as string,
    }));
  }

  /**
   * Points the workspace at a new database under new keys, and retires the old
   * database with the old keys, in one step. Only the retired record can still open
   * the old copy, and it goes when the copy does.
   */
  async rehome(
    id: string,
    to: {
      placement: PlacementRef;
      dsnEnc: Uint8Array;
      dataKeyWrapped: Uint8Array;
      logKeyWrapped: Uint8Array;
    },
    old: {
      placement: PlacementRef;
      dsnEnc: Uint8Array;
      dataKeyWrapped: Uint8Array;
      logKeyWrapped: Uint8Array;
    },
    destroyAfter: Date,
  ): Promise<void> {
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO retired_database (workspace_id, placement, dsn_enc, data_key_wrapped, log_key_wrapped, destroy_after)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          id,
          JSON.stringify(old.placement),
          Buffer.from(old.dsnEnc),
          Buffer.from(old.dataKeyWrapped),
          Buffer.from(old.logKeyWrapped),
          destroyAfter.toISOString(),
        ],
      );
      await tx.query(
        `UPDATE workspace SET placement = $2, dsn_enc = $3, data_key_wrapped = $4, log_key_wrapped = $5,
                state = 'ACTIVE', state_since = $6 WHERE id = $1`,
        [
          id,
          JSON.stringify(to.placement),
          Buffer.from(to.dsnEnc),
          Buffer.from(to.dataKeyWrapped),
          Buffer.from(to.logKeyWrapped),
          this.stamp(),
        ],
      );
    });
  }

  async setMoved(id: string, url: string): Promise<void> {
    await this.many(
      `UPDATE workspace SET state = 'MOVED', state_since = $3, moved_to_url = $2, moved_at = $3 WHERE id = $1`,
      [id, url, this.stamp()],
    );
  }

  /** Notes where a move is headed before it starts, so a move that stalls can be told from one that never began. */
  async setMoveTarget(id: string, url: string | null): Promise<void> {
    await this.many("UPDATE workspace SET moved_to_url = $2 WHERE id = $1", [id, url]);
  }

  async movedBefore(cutoff: Date): Promise<WorkspaceRow[]> {
    return (
      await this.many<R>(`SELECT * FROM workspace WHERE state = 'MOVED' AND moved_at < $1`, [
        cutoff.toISOString(),
      ])
    ).map(toWorkspace);
  }

  /** Workspaces that exist although a receipt says they were wiped: what a restore of this database brings back. */
  async wipedButPresent(): Promise<WorkspaceRow[]> {
    return (
      await this.many<R>(
        `SELECT w.* FROM workspace w JOIN wipe_receipt r ON r.workspace_id = w.id WHERE w.state <> 'WIPING'`,
      )
    ).map(toWorkspace);
  }

  async wiping(): Promise<WorkspaceRow[]> {
    return (await this.many<R>(`SELECT * FROM workspace WHERE state = 'WIPING'`)).map(toWorkspace);
  }

  /** Destroys the keys and marks the workspace as being wiped, in one statement. */
  /** False when the kitchen is being moved (since `moveStopped` or later) or handing months over: nothing was destroyed. */
  async destroyKeys(id: string, moveStopped: Date): Promise<boolean> {
    return (
      (
        await this.many(
          `UPDATE workspace SET state = 'WIPING', state_since = $2, data_key_wrapped = NULL, log_key_wrapped = NULL
            WHERE id = $1 AND state <> 'ARCHIVING' AND (state <> 'MIGRATING' OR state_since < $3) RETURNING id`,
          [id, this.stamp(), moveStopped.toISOString()],
        )
      ).length === 1
    );
  }

  async retiredDue(
    now: Date,
  ): Promise<{ id: string; workspaceId: string; placement: PlacementRef; dsnEnc: Bytes }[]> {
    const rows = await this.many<R>(
      `SELECT id, workspace_id, placement, dsn_enc FROM retired_database WHERE destroyed_at IS NULL AND destroy_after <= $1`,
      [now.toISOString()],
    );
    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      placement: r.placement,
      dsnEnc: Uint8Array.from(r.dsn_enc),
    }));
  }

  async retiredOf(
    workspaceId: string,
  ): Promise<{ id: string; placement: PlacementRef; dsnEnc: Bytes }[]> {
    const rows = await this.many<R>(
      `SELECT id, placement, dsn_enc FROM retired_database WHERE workspace_id = $1 AND destroyed_at IS NULL`,
      [workspaceId],
    );
    return rows.map((r) => ({
      id: r.id,
      placement: r.placement,
      dsnEnc: Uint8Array.from(r.dsn_enc),
    }));
  }

  /** Retired copies whose keys still exist, for re-wrapping them under a new master key. */
  async retiredWithKeys(): Promise<
    {
      id: string;
      workspaceId: string;
      dsnEnc: Bytes;
      dataKeyWrapped: Bytes;
      logKeyWrapped: Bytes;
    }[]
  > {
    const rows = await this.many<R>(
      `SELECT id, workspace_id, dsn_enc, data_key_wrapped, log_key_wrapped FROM retired_database
        WHERE destroyed_at IS NULL AND data_key_wrapped IS NOT NULL AND log_key_wrapped IS NOT NULL`,
    );
    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      dsnEnc: must(bytes(r.dsn_enc)),
      dataKeyWrapped: must(bytes(r.data_key_wrapped)),
      logKeyWrapped: must(bytes(r.log_key_wrapped)),
    }));
  }

  /**
   * Swaps in the same secrets wrapped under a new master key, only if nothing changed in the
   * meantime: a move or a wipe that got there first wins, and keys that were destroyed stay so.
   */
  async rewrapWorkspace(id: string, from: Wrapped, to: Wrapped): Promise<boolean> {
    return (
      (
        await this.many(
          `UPDATE workspace SET dsn_enc = $5, data_key_wrapped = $6, log_key_wrapped = $7
            WHERE id = $1 AND dsn_enc = $2 AND data_key_wrapped = $3 AND log_key_wrapped = $4 RETURNING id`,
          [
            id,
            ...[
              from.dsnEnc,
              from.dataKeyWrapped,
              from.logKeyWrapped,
              to.dsnEnc,
              to.dataKeyWrapped,
              to.logKeyWrapped,
            ].map((b) => Buffer.from(b)),
          ],
        )
      ).length === 1
    );
  }

  async rewrapRetired(id: string, from: Wrapped, to: Wrapped): Promise<boolean> {
    return (
      (
        await this.many(
          `UPDATE retired_database SET dsn_enc = $5, data_key_wrapped = $6, log_key_wrapped = $7
            WHERE id = $1 AND dsn_enc = $2 AND data_key_wrapped = $3 AND log_key_wrapped = $4 RETURNING id`,
          [
            id,
            ...[
              from.dsnEnc,
              from.dataKeyWrapped,
              from.logKeyWrapped,
              to.dsnEnc,
              to.dataKeyWrapped,
              to.logKeyWrapped,
            ].map((b) => Buffer.from(b)),
          ],
        )
      ).length === 1
    );
  }

  /** Destroys the keys that open a retired copy. Done before the copy itself is removed. */
  async shredRetired(id: string): Promise<void> {
    await this.many(
      `UPDATE retired_database SET data_key_wrapped = NULL, log_key_wrapped = NULL WHERE id = $1`,
      [id],
    );
  }

  /** What is kept about a workspace, as counts, for the wipe receipt. */
  async footprint(workspaceId: string): Promise<Record<string, number>> {
    const r = await this.one<R>(
      `SELECT (SELECT count(*) FROM membership WHERE workspace_id = $1)::int AS memberships,
              (SELECT count(*) FROM invite WHERE workspace_id = $1)::int AS invites,
              (SELECT count(*) FROM usage_daily WHERE workspace_id = $1)::int AS usage_days,
              (SELECT count(*) FROM retired_database WHERE workspace_id = $1 AND destroyed_at IS NULL)::int AS retired_databases`,
      [workspaceId],
    );
    return r as Record<string, number>;
  }

  /** Usage counts older than the cutoff; the meter only ever looks two days back. */
  async pruneUsage(before: string): Promise<number> {
    return (await this.many(`DELETE FROM usage_daily WHERE day < $1 RETURNING 1`, [before])).length;
  }

  async pruneInvites(before: Date): Promise<number> {
    return (
      await this.many(
        `DELETE FROM invite WHERE (accepted_at IS NOT NULL OR expires_at < $1) AND created_at < $1 RETURNING 1`,
        [before.toISOString()],
      )
    ).length;
  }

  async deleteRetired(id: string): Promise<void> {
    await this.many(`DELETE FROM retired_database WHERE id = $1`, [id]);
  }

  /**
   * Removes the workspace and everything that points at it, and the account of anyone who was only a member of it
   * (a cook, a person who eats there) and has no place anywhere else, in a kitchen or in an organisation's head
   * office. The accounts of the kitchen's admins stay: deleting a kitchen is not deleting the person, who lands on
   * their kitchens, which may be none, and can start another.
   */
  async deleteWorkspaceAndOrphans(id: string): Promise<{ accountsRemoved: number }> {
    return this.db.tx(async (tx) => {
      const members = (
        await tx.query<R>(
          `SELECT DISTINCT account_id FROM membership WHERE workspace_id = $1
              AND account_id NOT IN (SELECT account_id FROM membership WHERE workspace_id = $1 AND role = 'admin')`,
          [id],
        )
      ).map((r) => r.account_id as string);
      await tx.query(`DELETE FROM workspace WHERE id = $1`, [id]);
      const gone = members.length
        ? await tx.query(
            `DELETE FROM account a WHERE a.id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM membership m WHERE m.account_id = a.id)
               AND NOT EXISTS (SELECT 1 FROM organisation_member om WHERE om.account_id = a.id) RETURNING a.id`,
            [members],
          )
        : [];
      return { accountsRemoved: gone.length };
    });
  }

  async insertReceipt(r: {
    workspaceId: string;
    requestedAt: Date;
    manifest: unknown;
    digest: string;
  }): Promise<void> {
    await this.many(
      `INSERT INTO wipe_receipt (workspace_id, requested_at, manifest, digest) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [r.workspaceId, r.requestedAt.toISOString(), JSON.stringify(r.manifest), r.digest],
    );
  }

  async receipt(workspaceId: string): Promise<R | undefined> {
    return this.one<R>(
      `SELECT workspace_id, requested_at, completed_at, manifest, digest FROM wipe_receipt WHERE workspace_id = $1`,
      [workspaceId],
    );
  }

  // --- invitations that need no link ----------------------------------------

  async createAutoInvite(i: {
    workspaceId: string;
    personId: string;
    email: string;
    expiresAt: Date;
  }): Promise<void> {
    const hash = crypto.getRandomValues(new Uint8Array(32)); // never shown to anyone: the verified email is the key
    await this.many(
      `INSERT INTO invite (workspace_id, person_id, email, token_hash, auto, expires_at) VALUES ($1,$2,$3,$4,true,$5)`,
      [
        i.workspaceId,
        i.personId,
        i.email.toLowerCase(),
        Buffer.from(hash),
        i.expiresAt.toISOString(),
      ],
    );
  }

  async pendingAutoInvites(
    email: string,
    now: Date,
  ): Promise<{ id: string; workspaceId: string; personId: string }[]> {
    const rows = await this.many<R>(
      `SELECT id, workspace_id, person_id FROM invite WHERE auto AND email = $1 AND accepted_at IS NULL AND expires_at > $2`,
      [email.toLowerCase(), now.toISOString()],
    );
    return rows.map((r) => ({
      id: r.id,
      workspaceId: r.workspace_id,
      personId: r.person_id,
    }));
  }

  // --- usage and events ---------------------------------------------------

  async addUsage(
    workspaceId: string,
    day: string,
    requests: number,
    rejected: number,
  ): Promise<void> {
    await this.many(
      `INSERT INTO usage_daily (workspace_id, day, requests, rejected) VALUES ($1,$2,$3,$4)
       ON CONFLICT (workspace_id, day) DO UPDATE SET requests = usage_daily.requests + EXCLUDED.requests, rejected = usage_daily.rejected + EXCLUDED.rejected`,
      [workspaceId, day, requests, rejected],
    );
  }

  /** Requests in the last day: today's count plus the part of yesterday's that is still inside 24 hours. */
  async requestsLast24h(
    workspaceId: string,
    today: string,
    fractionOfDayElapsed: number,
  ): Promise<number> {
    const rows = await this.many<R>(
      `SELECT day, requests FROM usage_daily WHERE workspace_id = $1 AND day >= ($2::date - 1)`,
      [workspaceId, today],
    );
    let total = 0;
    for (const r of rows)
      total += r.day === today ? r.requests : Math.round(r.requests * (1 - fractionOfDayElapsed));
    return total;
  }

  async requestsToday(day: string): Promise<{ total: number; byWorkspace: Map<string, number> }> {
    const rows = await this.many<R>(
      "SELECT workspace_id, requests FROM usage_daily WHERE day = $1",
      [day],
    );
    return {
      total: rows.reduce((a, r) => a + r.requests, 0),
      byWorkspace: new Map(rows.map((r) => [r.workspace_id, r.requests])),
    };
  }

  async event(kind: string, workspaceId: string | null, detail: Row = {}): Promise<void> {
    await this.many("INSERT INTO platform_event (kind, workspace_id, detail) VALUES ($1,$2,$3)", [
      kind,
      workspaceId,
      JSON.stringify(detail),
    ]);
  }

  async events(limit = 100): Promise<R[]> {
    return this.many<R>(
      "SELECT id, at, kind, workspace_id, detail FROM platform_event ORDER BY id DESC LIMIT $1",
      [limit],
    );
  }
}
