import {
  checkMoneyImport,
  type MoneyDrop,
  modernTimeZone,
  parseBundle,
  unsupportedRules,
} from "@alimentation/core";
import { FieldCipher } from "../crypto/fields.ts";
import { loadWorkspaceKeys, newWorkspaceKeys } from "../crypto/keys.ts";
import { WORKSPACE_MIGRATIONS } from "../db/migrations.generated.ts";
import { sealDsns } from "../directory.ts";
import { claimAutoInvites } from "../platform/invites.ts";
import {
  admissionFor,
  capacityNow,
  capsOf,
  checkSlug,
  limitsFor,
  moneyFor,
  moneyNotAllowed,
  type PlatformDeps,
  writeCaps,
} from "../platform/workspaces.ts";
import { importBundle } from "./import.ts";

const INVITE_DAYS = 90;

class Refused extends Error {
  constructor(readonly code: ReceiveReport["code"] = "invalid") {
    super();
  }
}

export interface ReceiveReport {
  ok: boolean;
  dryRun: boolean;
  /** These are told apart from a bundle that is wrong, because the caller can act on them. */
  code:
    | "ok"
    | "invalid"
    | "slug_taken"
    | "full"
    | "money_not_allowed"
    | "money_bundle_into_meals_only"
    | "meals_bundle_into_money"
    | "currency_mismatch"
    | "drop_not_confirmed"
    | "money_cannot_be_dropped";
  /** What leaving the money behind loses (a money kitchen becoming one without); empty otherwise. */
  dropped: MoneyDrop[];
  problems: string[];
  digest: string | null;
  counts: Record<string, number>;
  url: string | null;
}

/**
 * The receiving end of a move between instances. Makes a workspace of its own for
 * the bundle (new database, new keys), loads it with the same proof a local import
 * gives, and leaves the people who were in it a way back in: an invitation that is
 * claimed by signing in with the same verified email.
 */
export async function receiveWorkspace(
  p: PlatformDeps,
  input: {
    slug: string;
    bundle: unknown;
    dryRun: boolean;
    /** Whether the kitchen it becomes tracks money. Left out, as the bundle's kitchen was. */
    moneyEnabled?: boolean;
    /** Agrees to leave the money behind, when the kitchen made here keeps none. */
    dropMoney?: boolean;
    /** The kitchen's name, typed to confirm that. */
    confirmName?: string;
  },
): Promise<ReceiveReport> {
  const report: ReceiveReport = {
    ok: false,
    dryRun: input.dryRun,
    code: "invalid",
    dropped: [],
    problems: [],
    digest: null,
    counts: {},
    url: null,
  };
  const slugProblem = checkSlug(input.slug);
  if (slugProblem) return { ...report, problems: [slugProblem] };
  const parsed = await parseBundle(input.bundle);
  if (!parsed.ok) return { ...report, problems: parsed.problems };
  const bundle = parsed.bundle;
  report.digest = bundle.manifest.digest;
  report.counts = bundle.manifest.counts;
  const unsupported = unsupportedRules(bundle);
  if (unsupported.length) return { ...report, problems: unsupported };
  // What the new kitchen will be, before anything is made: this instance may not allow money, and a kitchen
  // that tracks it can only go to one that does.
  let targetMoney: boolean;
  try {
    targetMoney = moneyFor(p.config, input.moneyEnabled ?? bundle.workspace.moneyEnabled);
  } catch {
    const e = moneyNotAllowed();
    return { ...report, code: "money_not_allowed", problems: [e.message] };
  }
  const check = checkMoneyImport(bundle, {
    moneyEnabled: targetMoney,
    dropMoney: input.dropMoney === true,
    ...(input.confirmName === undefined ? {} : { confirmName: input.confirmName }),
  });
  report.dropped = check.drops;
  if (check.refusal)
    return { ...report, code: check.refusal.code, problems: [check.refusal.message] };
  if (await p.control.workspaceBySlug(input.slug))
    return { ...report, code: "slug_taken", problems: ["That address is already taken here."] };
  if (!(await capacityNow(p)).open)
    return {
      ...report,
      code: "full",
      problems: ["This instance has no room for another workspace."],
    };

  report.url = `${p.config.appOrigin}/w/${input.slug}`;
  if (input.dryRun) return { ...report, ok: true, code: "ok" };

  const id = crypto.randomUUID();
  const provisioned = await p.placement.provision(id, WORKSPACE_MIGRATIONS);
  let inserted = false;
  try {
    const wrapped = await newWorkspaceKeys(p.keyring, id);
    const cipher = new FieldCipher(await loadWorkspaceKeys(p.keyring, id, wrapped));
    const limits = limitsFor(p.config);
    const admitted = await p.control.insertWorkspace(
      {
        id,
        slug: input.slug,
        displayName: bundle.workspace.name,
        placement: provisioned.ref,
        dsnEnc: await sealDsns(p.keyring, id, {
          app: provisioned.appUrl,
          owner: provisioned.ownerUrl,
        }),
        dataKeyWrapped: wrapped.dataKeyWrapped,
        logKeyWrapped: wrapped.logKeyWrapped,
        timeZone: modernTimeZone(bundle.workspace.timeZone),
        limits,
        createdBy: null,
      },
      admissionFor(p.config, false),
    );
    if (admitted !== "ok") {
      report.problems = ["This instance has no room for another workspace."];
      throw new Refused("full");
    }
    inserted = true;

    const owner = p.openDb(provisioned.ownerUrl, { ephemeral: true });
    try {
      const imported = await importBundle(owner, cipher, bundle, {
        dryRun: false,
        moneyEnabled: targetMoney,
        dropMoney: input.dropMoney === true,
        ...(input.confirmName === undefined ? {} : { confirmName: input.confirmName }),
      });
      if (!imported.ok) {
        report.problems = imported.problems;
        throw new Refused(imported.code);
      }
      report.counts = imported.counts;
      await writeCaps(owner, capsOf(p.config, limits));
    } finally {
      await owner.close();
    }

    const expiresAt = new Date(p.now().getTime() + INVITE_DAYS * 86_400_000);
    // One for each person and address: the roles come from the person's own grants when it is used.
    const asked = new Map(bundle.members.map((m) => [`${m.personId}|${m.email.toLowerCase()}`, m]));
    for (const m of asked.values()) {
      await p.control.createAutoInvite({
        workspaceId: id,
        personId: m.personId,
        email: m.email,
        expiresAt,
      });
    }
    // People who already have an account here get in at once; the rest on first sign-in.
    for (const email of new Set(bundle.members.map((m) => m.email.toLowerCase()))) {
      const account = await p.control.accountByEmail(email);
      if (account) await claimAutoInvites(p, account);
    }
    await p.control.event("workspace.received", id, { placement: provisioned.ref.kind });
    return { ...report, ok: true, code: "ok" };
  } catch (e) {
    if (inserted) await p.control.deleteWorkspaceRow(id).catch(() => undefined);
    await p.placement.destroy(provisioned.ref).catch(() => undefined);
    if (e instanceof Refused) return { ...report, ok: false, code: e.code, url: null };
    throw e;
  }
}
