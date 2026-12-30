import {
  localNow,
  MAX_PEOPLE_IMPORT_BYTES,
  must,
  type OrganisationDto,
  type OrganisationKitchenDto,
  pathHere,
  ROLE_ACTIONS,
  type Role,
  type Special,
} from "@alimentation/core";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as z from "zod";
import type { AgentScope } from "./agent-scopes.ts";
import {
  DEFAULT_KEY_DAYS,
  hashAgentToken,
  LOG_TOOLS,
  looksLikeAgentToken,
  MAX_ACTIVE_KEYS,
  newAgentToken,
  routeFor,
  toolsFor,
  toolsForGrant,
} from "./agents.ts";
import { OidcClient, OidcError } from "./auth/oidc.ts";
import { SESSION_TTL, type TokenSigner } from "./auth/session.ts";
import type { Config } from "./config.ts";
import type { AccountRow, AgentKeyRow, ControlRepo } from "./control/repo.ts";
import { sameSecret } from "./crypto/aead.ts";
import { KeysDestroyedError } from "./crypto/keys.ts";
import type { Directory, WorkspaceHandle } from "./directory.ts";
import {
  applyArchive,
  cancelArchive,
  confirmArchive,
  prepareArchive,
  retentionStatus,
  setWindow,
} from "./lifecycle/archive.ts";
import { exportWorkspace } from "./lifecycle/bundleio.ts";
import { housekeeping } from "./lifecycle/housekeeping.ts";
import { moveToDatabase, moveToInstance, previewMove, releaseMove } from "./lifecycle/move.ts";
import { receiveWorkspace } from "./lifecycle/receive.ts";
import { operatorRetention } from "./lifecycle/retention-scan.ts";
import { toReceipt, wipeWorkspace } from "./lifecycle/wipe.ts";
import type { Gate } from "./limits/gate.ts";
import {
  COMPLETABLE,
  type CompletionContext,
  canRead,
  complete,
  getPrompt,
  type KitchenWords,
  kitchenGuide,
  LEDGER_TEMPLATE,
  type LogWords,
  logBody,
  type Boot as McpBoot,
  parseResource,
  promptArguments,
  promptIsMoney,
  promptNeeds,
  promptsFor,
  resourcesFor,
  resourceTemplatesFor,
  toolTitle,
} from "./mcp-content.ts";
import {
  ACCESS_TTL_SECONDS,
  authorizationServerMetadata,
  backTo,
  type ClientDocument,
  ClientDocumentError,
  CODE_TTL_SECONDS,
  challengeHeader,
  cleanClientName,
  DOCUMENT_CACHE_SECONDS,
  fetchClientDocument,
  hashSecret,
  isDocumentAddress,
  looksLikeAccessToken,
  looksLikeCode,
  looksLikeRefreshToken,
  MAX_ACTIVE_GRANTS,
  MAX_UNUSED_REGISTRATIONS,
  mcpUrl,
  newAccessToken,
  newCode,
  newRefreshToken,
  type ParsedAuthorization,
  parseAuthorization,
  permissionsFor,
  protectedResourceMetadata,
  REFRESH_TTL_SECONDS,
  REGISTRATION_TTL_SECONDS,
  redirectHost,
  redirectProblem,
  SCOPE,
  verifierMatches,
} from "./oauth.ts";
import { needMet, schemaOf } from "./openapi.ts";
import {
  acceptInvite,
  claimAutoInvites,
  createInvite,
  newToken,
  previewInvite,
  tokenHash,
} from "./platform/invites.ts";
import {
  capacityDetail,
  capacityNow,
  checkSlug,
  createWorkspace,
  MAX_WAITING,
  type PlatformDeps,
  setWorkspaceLimits,
  startRefusal,
} from "./platform/workspaces.ts";
import {
  AcceptInvite,
  ApplyRetention,
  ApproveSignup,
  CancelRetention,
  ClaimsQuery,
  CloseMonth,
  ConfirmBody,
  CreateAgentKey,
  CreateClaim,
  CreateDiet,
  CreateHoliday,
  CreateItem,
  CreateMenu,
  CreateOrganisation,
  CreatePerson,
  CreatePlate,
  CreatePolicy,
  CreateRateCard,
  CreateRequest,
  CreateService,
  CreateSettlement,
  CreateSpecial,
  CreateStanding,
  CreateWorkspace,
  DecideClaim,
  DecideRequest,
  DeleteSpecialQuery,
  DevLogin,
  EndStanding,
  ImportHolidays,
  ImportPeople,
  ImportPeopleQuery,
  InvitePerson,
  JoinHeadOffice,
  JoinOrganisation,
  LedgerQuery,
  LogBatch,
  LogBody,
  LogQuery,
  MAX_ARCHIVE_UPLOAD_BYTES,
  MAX_BUNDLE_BYTES,
  MAX_JSON_BYTES,
  MAX_MCP_BYTES,
  MigrateReceive,
  Month,
  MoveBody,
  MoveTarget,
  OauthDecision,
  OrganisationKitchen,
  PageQuery,
  PlateQuery,
  PlatesQuery,
  PrepareRetention,
  PrepQuery,
  RequestsQuery,
  RetentionWindow,
  ReverseClaim,
  ROLE_ORDER,
  ServiceDay,
  SetEnrolments,
  SetLimits,
  SetLocale,
  SetRoles,
  SpecialsQuery,
  StandingQuery,
  StatementsQuery,
  UpdateDiet,
  UpdateHoliday,
  UpdateItem,
  UpdatePerson,
  UpdateService,
  UpdateSpecial,
} from "./schemas.ts";
import { SECURITY_HEADERS } from "./security.ts";
import { type Actor, resolveActors } from "./workspace/context.ts";
import { ApiError, forbidden, invalid } from "./workspace/errors.ts";
import { noMoney } from "./workspace/service.ts";

export interface AppDeps {
  config: Config;
  control: ControlRepo;
  directory: Directory;
  platform: PlatformDeps;
  signer: TokenSigner;
  oidc: OidcClient | null;
  gate: Gate;
  now: () => Date;
  /** One line per request; carries no names, notes or query strings. */
  log?: (entry: Record<string, unknown>) => void;
  /** Hosts that run work after the response (Workers' `waitUntil`) can plug in here. */
  schedule?: (p: Promise<unknown>) => void;
  /** The addresses a name has, where the host can ask (Node): a client's document is fetched only from a public one. */
  resolveHost?: (host: string) => Promise<string[]>;
}

interface SessionAccount {
  id: string;
  email: string;
  name: string | null;
}

type Vars = {
  account: SessionAccount | null;
  reqId: string;
  handle: WorkspaceHandle;
  actor: Actor;
  roles: Role[];
  /** The role the page is showing (`x-patch-as`), when a save is made in another role's name. */
  viewer: Actor | null;
  /** Set when the request came with an agent's key or an access token of a connected app. */
  agent: Agent | null;
};

/** What a key or an access token says of who is asking: for one kitchen, as one person, in one role. */
interface Agent {
  kind: "key" | "oauth";
  /** The key's or the grant's id. */
  id: string;
  /** What the kitchen's record calls it: the key's name, or what the app calls itself. */
  label: string;
  accountId: string;
  email: string;
  displayName: string | null;
  workspaceId: string;
  role: Role;
  /** A key's scopes. */
  scopes: AgentScope[];
  /** A connected app's permissions: `read` and the ids of what the person ticked. */
  permissions: string[];
}

/** Answered for any site, with the CORS headers: the metadata, and the endpoints a client calls with a secret of its own. */
const CROSS_SITE = /^\/(\.well-known\/|oauth\/(token|register|revoke)$|mcp$)/;
/** Of those, the ones that take a write. The sign-in's own checks (a session, an Origin) do not apply: there is no session in them. */
const CROSS_SITE_WRITES = /^\/(oauth\/(token|register|revoke)|mcp)$/;

export function buildApp(deps: AppDeps): Hono<{ Variables: Vars }> {
  const { config } = deps;
  const app = new Hono<{ Variables: Vars }>();
  const sessionCookie = config.secure ? "__Host-session" : "session";
  const flowCookie = config.secure ? "__Host-signin" : "signin";
  const actorCache = new Map<string, { at: number; actors: Actor[] }>();
  const accountSeen = new Map<string, number>();

  // --- every request -----------------------------------------------------

  app.use("*", async (c, next) => {
    const started = Date.now();
    c.set("reqId", crypto.randomUUID());
    c.set("account", null);
    c.set("agent", null);
    await next();
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);
    if (config.secure) c.header("strict-transport-security", "max-age=31536000");
    if (
      c.req.path.startsWith("/api") ||
      c.req.path.startsWith("/auth") ||
      c.req.path.startsWith("/oauth")
    )
      c.header("cache-control", "no-store");
    deps.log?.({
      t: new Date().toISOString(),
      id: c.get("reqId"),
      method: c.req.method,
      route: c.req.routePath,
      status: c.res.status,
      ms: Date.now() - started,
      ws: c.get("handle")?.logName,
      role: c.get("actor")?.role,
    });
  });

  // What an app in a browser needs to read the metadata, register, trade a code or a token, and speak MCP. None of
  // these reads the session cookie, and none sends credentials of the page: each is answered for whoever asks, or
  // for the bearer of a secret that is in the request itself.
  app.use("*", async (c, next) => {
    if (!CROSS_SITE.test(c.req.path)) return next();
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
      "access-control-allow-headers": "authorization, content-type, mcp-protocol-version",
      "access-control-expose-headers": "www-authenticate",
      "access-control-max-age": "600",
    };
    if (c.req.method === "OPTIONS") return c.body(null, 204, headers);
    await next();
    for (const [name, value] of Object.entries(headers)) c.header(name, value);
  });

  // A browser sends Origin and Sec-Fetch-Site on writes: refuse any that come from elsewhere.
  app.use("*", async (c, next) => {
    if (
      c.req.method !== "GET" &&
      c.req.method !== "HEAD" &&
      c.req.method !== "OPTIONS" &&
      !CROSS_SITE_WRITES.test(c.req.path)
    ) {
      const origin = c.req.header("origin");
      const site = c.req.header("sec-fetch-site");
      if ((origin && origin !== config.appOrigin) || site === "cross-site")
        throw forbidden("That request came from another site.");
    }
    await next();
  });

  app.use("*", async (c, next) => {
    let p = await deps.signer.verify<{ a: string; e: string; n: string | null }>(
      getCookie(c, sessionCookie),
      deps.now(),
    );
    if (p) {
      // A session is a signed cookie, so it outlives the account it names unless asked.
      // Checked once a minute per account, not on every request.
      const nowMs = deps.now().getTime();
      const seen = accountSeen.get(p.a);
      if (seen === undefined || nowMs - seen > 60_000) {
        if (await deps.control.account(p.a)) {
          if (accountSeen.size > 5000) accountSeen.clear();
          accountSeen.set(p.a, nowMs);
        } else {
          accountSeen.delete(p.a);
          deleteCookie(c, sessionCookie, { path: "/", secure: config.secure });
          p = null;
        }
      }
    }
    if (p) c.set("account", { id: p.a, email: p.e, name: p.n });
    await next();
  });

  app.onError((e, c) => {
    const id = c.get("reqId");
    if (e instanceof ApiError) {
      if (e.status === 429 && e.code !== "rate_limited") c.header("retry-after", "60");
      return c.json(
        { error: { code: e.code, message: e.message, issues: e.issues, id, ...e.extra } },
        e.status as 400,
      );
    }
    if (e instanceof z.ZodError) {
      return c.json(
        {
          error: {
            code: "invalid",
            message: e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
            id,
          },
        },
        422,
      );
    }
    if (e instanceof KeysDestroyedError)
      return c.json(
        { error: { code: "gone", message: "This workspace has been deleted.", id } },
        410,
      );
    if (e instanceof OidcError)
      return c.json({ error: { code: "sign_in_failed", message: e.message, id } }, 400);
    // The database a kitchen's records point at is not there. It may be back in a moment (a restore, a rename, a
    // failover), and its keys and records are all that make it readable then, so nothing is removed: only a wipe,
    // which someone asks for, does that.
    const missing = (e as { code?: string }).code === "3D000";
    deps.log?.({
      t: new Date().toISOString(),
      id,
      level: "error",
      route: c.req.routePath,
      error: missing ? "DatabaseMissing" : (e as Error).name,
    });
    if (missing)
      return c.json(
        {
          error: {
            code: "database_unavailable",
            message: "This kitchen’s database cannot be found right now. Try again later.",
            id,
          },
        },
        503,
      );
    return c.json(
      { error: { code: "internal", message: "Something went wrong on our side.", id } },
      500,
    );
  });

  /**
   * Reads a body, stopping as soon as it is larger than `max` bytes. The size is
   * counted as it arrives, not taken from the header, which a sender can leave out.
   */
  const readBytes = async (
    c: Context,
    max: number,
    from: Request = c.req.raw,
  ): Promise<Uint8Array> => {
    if (Number(c.req.header("content-length") ?? 0) > max) throw tooLarge();
    const stream = from.body;
    if (!stream) throw new ApiError(400, "bad_json", "Send a JSON body.");
    const reader = stream.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      parts.push(value);
    }
    const all = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      all.set(part, at);
      at += part.byteLength;
    }
    return all;
  };
  const readBody = async (c: Context, max: number): Promise<unknown> => {
    try {
      return JSON.parse(new TextDecoder().decode(await readBytes(c, max)));
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(400, "bad_json", "Send a JSON body.");
    }
  };
  const tooLarge = () =>
    new ApiError(413, "too_large", "That is larger than this service accepts in one request.");

  const parse = async <S extends z.ZodTypeAny>(
    c: Context,
    schema: S,
    max = MAX_JSON_BYTES,
  ): Promise<z.infer<S>> => schema.parse(await readBody(c, max));

  const needAccount = (c: Context<{ Variables: Vars }>): SessionAccount => {
    const a = c.get("account");
    if (!a) throw new ApiError(401, "signed_out", "Sign in first.");
    return a;
  };
  const isOperator = (a: SessionAccount) => config.operators.has(a.email);
  const asRow = (a: SessionAccount): AccountRow => ({
    id: a.id,
    email: a.email,
    displayName: a.name,
  });

  // --- signing in --------------------------------------------------------

  const safeReturn = (to: string | undefined) => pathHere(to) ?? "/app";

  const startSession = async (c: Context<{ Variables: Vars }>, account: AccountRow) => {
    // A workspace that arrived from another instance is waiting for this email.
    await claimAutoInvites(deps.platform, account).catch(() => undefined);
    const token = await deps.signer.sign(
      { a: account.id, e: account.email, n: account.displayName },
      SESSION_TTL,
      deps.now(),
    );
    setCookie(c, sessionCookie, token, {
      httpOnly: true,
      secure: config.secure,
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_TTL,
    });
  };

  app.get("/auth/login", async (c) => {
    if (!deps.oidc)
      throw new ApiError(501, "no_provider", "Sign-in is not configured on this server.");
    const flow = OidcClient.newFlow();
    const redirectUri = `${config.appOrigin}/auth/callback`;
    const token = await deps.signer.sign(
      { ...flow, r: safeReturn(c.req.query("returnTo")) },
      600,
      deps.now(),
    );
    setCookie(c, flowCookie, token, {
      httpOnly: true,
      secure: config.secure,
      sameSite: "Lax",
      path: "/",
      maxAge: 600,
    });
    return c.redirect(await deps.oidc.authorizeUrl({ redirectUri, ...flow }), 302);
  });

  app.get("/auth/callback", async (c) => {
    if (!deps.oidc)
      throw new ApiError(501, "no_provider", "Sign-in is not configured on this server.");
    const flow = await deps.signer.verify<{
      state: string;
      nonce: string;
      verifier: string;
      r: string;
    }>(getCookie(c, flowCookie), deps.now());
    deleteCookie(c, flowCookie, { path: "/", secure: config.secure });
    const code = c.req.query("code");
    if (!flow || !code || c.req.query("state") !== flow.state)
      throw new OidcError("This sign-in link has expired. Start again.");
    const who = await deps.oidc.exchange({
      code,
      verifier: flow.verifier,
      nonce: flow.nonce,
      redirectUri: `${config.appOrigin}/auth/callback`,
    });
    const account = await deps.control.upsertAccount({
      issuer: must(config.oidc).issuer,
      sub: who.sub,
      email: who.email,
      name: who.name,
    });
    await startSession(c, account);
    return c.redirect(safeReturn(flow.r), 302);
  });

  app.post("/auth/dev-login", async (c) => {
    if (!config.authDev) throw new ApiError(404, "not_found", "Not found.");
    const b = await parse(c, DevLogin);
    // Asked on every step, the first too, so that without the code nothing is learnt, not even whether an account exists.
    if (config.authDevCode !== null && !(await sameSecret(b.code ?? "", config.authDevCode)))
      throw new ApiError(
        403,
        "bad_code",
        "That sign-in code is not right. It is shown where the app was started.",
      );
    // An address with no account and no name yet is only asked about: nobody is signed in, and nothing is made,
    // until the name comes with the second request. Otherwise a refresh in between would show a half-made account.
    if (b.name === undefined && !(await deps.control.accountByEmail(b.email.toLowerCase())))
      return c.json({ account: { id: null, email: b.email, name: null } });
    const account = await deps.control.upsertAccount({
      issuer: "dev",
      sub: b.email.toLowerCase(),
      email: b.email,
      name: b.name ?? null,
    });
    await startSession(c, account);
    return c.json({ account: { id: account.id, email: account.email, name: account.displayName } });
  });

  app.post("/auth/logout", (c) => {
    deleteCookie(c, sessionCookie, { path: "/", secure: config.secure });
    return c.body(null, 204);
  });

  // --- the platform ------------------------------------------------------

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/public/capacity", async (c) => c.json(await capacityNow(deps.platform)));

  app.get("/api/me", async (c) => {
    const a = c.get("account");
    const base = {
      authDev: config.authDev,
      authDevCode: config.authDev && config.authDevCode !== null,
      signInWithProvider: !!deps.oidc,
      moneyAllowed: config.moneyAllowed,
    };
    if (!a) return c.json({ account: null, ...base });
    const [mine, organisations, start] = await Promise.all([
      deps.control.workspacesOf(a.id),
      deps.control.organisationsOf(a.id),
      startRefusal(deps.platform, asRow(a)),
    ]);
    return c.json({
      account: { id: a.id, email: a.email, name: a.name },
      operator: isOperator(a),
      signup: {
        mode: config.signup,
        refusal: start.refusal,
        requested: start.waiting,
        maxWorkspaces: config.maxWorkspacesPerAccount,
      },
      organisations,
      workspaces: mine.map(({ workspace: w, roles }) => ({
        slug: w.slug,
        name: w.displayName,
        state: w.state,
        movedTo: w.movedToUrl,
        roles,
      })),
      ...base,
    });
  });

  app.post("/api/workspaces", async (c) => {
    const a = needAccount(c);
    if (config.dedicated && !isOperator(a))
      throw forbidden("This instance is private. Ask whoever runs it to add a workspace.");
    const b = await parse(c, CreateWorkspace);
    return c.json(await createWorkspace(deps.platform, asRow(a), b), 201);
  });

  // Whether an address is free, asked as it is typed so the answer is there before "Create kitchen" is pressed. It
  // says only what making the kitchen would say (`slug_taken`), and passes the same rate limit as any request.
  app.get("/api/workspaces/address/:slug", async (c) => {
    const a = needAccount(c);
    const wait = deps.gate.throttle(`address:${a.id}`);
    if (wait !== null) {
      c.header("retry-after", String(wait));
      throw new ApiError(429, "rate_limited", "Slow down a little.");
    }
    const slug = c.req.param("slug");
    const problem = checkSlug(slug);
    if (problem) return c.json({ available: false, reason: problem, suggestion: null });
    if (!(await deps.control.workspaceBySlug(slug))) return c.json({ available: true });
    let suggestion: string | null = null;
    for (let n = 2; n <= 9 && suggestion === null; n++) {
      const tail = `-${n}`;
      const next = `${slug.slice(0, 40 - tail.length).replace(/-+$/, "")}${tail}`;
      if (!checkSlug(next) && !(await deps.control.workspaceBySlug(next))) suggestion = next;
    }
    return c.json({ available: false, reason: "That link is taken.", suggestion });
  });

  // Asking for a place, on an instance where kitchens are by invitation. The email is the signed-in account's own
  // (a verified one), never one in the body, so no one can put another person on the list. Asking twice is the
  // same as asking once, and the list is bounded so that open sign-in cannot fill it without end.
  app.post("/api/waitlist", async (c) => {
    const a = needAccount(c);
    const wait = deps.gate.throttle(`waitlist:${a.id}`);
    if (wait !== null) {
      c.header("retry-after", String(wait));
      throw new ApiError(429, "rate_limited", "Slow down a little.");
    }
    if (config.signup === "closed")
      throw new ApiError(
        403,
        "signup_closed",
        "This service is not taking new kitchens right now.",
      );
    if (config.signup === "open") return c.json({ status: "open" });
    const known = await deps.control.signupRequest(a.email);
    if (known?.approvedAt) return c.json({ status: "approved" });
    if (!known && (await deps.control.countWaiting()) >= MAX_WAITING)
      throw new ApiError(503, "full", "The waiting list is full for now. Try again later.");
    const made = await deps.control.askForPlace(a.email);
    return c.json({ status: made.approvedAt ? "approved" : "waiting" });
  });

  // Open: the page that an invitation link lands on names the kitchen and role before anyone signs in.
  app.get("/api/invites/preview", async (c) =>
    c.json(await previewInvite(deps.platform, c.req.query("token") ?? "")),
  );

  app.post("/api/invites/accept", async (c) => {
    const a = needAccount(c);
    const b = await parse(c, AcceptInvite);
    return c.json(await acceptInvite(deps.platform, asRow(a), b.token));
  });

  app.get("/api/platform/workspaces", async (c) => {
    const a = needAccount(c);
    if (!isOperator(a)) throw forbidden();
    const today = (await deps.control.requestsToday(deps.now().toISOString().slice(0, 10)))
      .byWorkspace;
    return c.json({
      capacity: await capacityDetail(deps.platform),
      workspaces: (await deps.control.allWorkspaces()).map((w) => ({
        id: w.id,
        slug: w.slug,
        state: w.state,
        placement: w.placement.kind,
        createdAt: w.createdAt,
        requestsToday: today.get(w.id) ?? 0,
        overSince: w.overSince,
        limits: w.limits,
        // State, where the live months begin, and counts: nothing of what the months hold, and no way to act.
        retention: operatorRetention(w.retention),
      })),
    });
  });

  // The organisations of the whole service, as counts and no names of people: whoever runs it can see that they
  // exist, and end one, but not what its head office sees.
  app.get("/api/platform/organisations", async (c) => {
    if (!isOperator(needAccount(c))) throw forbidden();
    return c.json({ organisations: await deps.control.allOrganisations() });
  });

  app.delete("/api/platform/organisations/:id", async (c) => {
    if (!isOperator(needAccount(c))) throw forbidden();
    const id = c.req.param("id") ?? "";
    if (!UUID.test(id) || !(await deps.control.organisation(id)))
      throw new ApiError(404, "not_found", "There is no such organisation.");
    await endOrganisation(id);
    await deps.control.event("organisation_deleted", null, { organisation: id, by: "operator" });
    return c.body(null, 204);
  });

  app.get("/api/platform/signups", async (c) => {
    const a = needAccount(c);
    if (!isOperator(a)) throw forbidden();
    return c.json({ mode: config.signup, requests: await deps.control.signupRequests() });
  });

  app.post("/api/platform/signups/approve", async (c) => {
    const a = needAccount(c);
    if (!isOperator(a)) throw forbidden();
    const b = await parse(c, ApproveSignup);
    const made = await deps.control.approveSignup(b.email, a.id);
    await deps.control.event("signup.approved", null, {});
    return c.json(made);
  });

  app.get("/api/platform/events", async (c) => {
    const a = needAccount(c);
    if (!isOperator(a)) throw forbidden();
    return c.json({ events: await deps.control.events(200) });
  });

  app.post("/api/platform/housekeeping", async (c) => {
    const a = needAccount(c);
    if (!isOperator(a)) throw forbidden();
    return c.json(await housekeeping(deps.platform));
  });

  const operatorTarget = async (c: Context<{ Variables: Vars }>) => {
    const a = needAccount(c);
    if (!isOperator(a)) throw forbidden();
    const row = await deps.control.workspaceBySlug(c.req.param("slug") ?? "");
    if (!row) throw new ApiError(404, "not_found", "There is no such workspace.");
    return row;
  };
  app.post("/api/platform/workspaces/:slug/wipe", async (c) => {
    const row = await operatorTarget(c);
    const out = await wipeWorkspace(deps.platform, row.id);
    return c.json(out, out.done ? 200 : 202);
  });
  app.post("/api/platform/workspaces/:slug/limits", async (c) => {
    const row = await operatorTarget(c);
    const b = await parse(c, SetLimits);
    return c.json({ limits: await setWorkspaceLimits(deps.platform, row, b) });
  });
  app.post("/api/platform/workspaces/:slug/release", async (c) => {
    const row = await operatorTarget(c);
    await releaseMove(deps.platform, row.id);
    return c.body(null, 204);
  });

  // A receipt names no one and is addressed by an id that cannot be guessed.
  app.get("/api/receipts/:id", async (c) => {
    const id = c.req.param("id") ?? "";
    const r = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
      ? await deps.control.receipt(id)
      : undefined;
    if (!r) throw new ApiError(404, "not_found", "There is no such receipt.");
    return c.json(toReceipt(r));
  });

  // The way in for a workspace sent from another instance. Absent unless a token is set.
  app.post("/_migrate/receive", async (c) => {
    if (!config.migrationToken) throw new ApiError(404, "not_found", "Not found.");
    const sent = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "";
    if (!(await sameSecret(sent, config.migrationToken)))
      throw new ApiError(401, "bad_token", "That token was not accepted.");
    const b = await parse(c, MigrateReceive, MAX_BUNDLE_BYTES);
    const report = await receiveWorkspace(deps.platform, b);
    const status = report.ok
      ? 200
      : report.code === "slug_taken"
        ? 409
        : report.code === "full"
          ? 503
          : 422;
    return c.json(report, status as 200);
  });

  // --- organisations: a head office over several kitchens ---------------------------------------
  //
  // A head office sees each of its kitchens' totals for the month and nothing that names anyone. It is not
  // made a member of a kitchen, and a kitchen is in it only because someone who is that kitchen's admin said
  // so. Either side can end it.

  const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const JOIN_TTL = 60 * 60 * 24 * 7;
  const MAX_ORGANISATIONS = 5;

  /** The head-office member this request is from, or a 404 that does not say which of the two it was. */
  const headOffice = async (c: Context<{ Variables: Vars }>) => {
    const a = needAccount(c);
    const id = c.req.param("id") ?? "";
    if (!UUID.test(id) || !(await deps.control.isOrganisationMember(id, a.id)))
      throw new ApiError(
        404,
        "not_found",
        "There is no such organisation, or you are not in its head office.",
      );
    return { a, id };
  };

  /** Ends an organisation, and makes each kitchen that shared with it forget the name it had cached for it. */
  const endOrganisation = async (id: string) => {
    const kitchens = await deps.control.organisationKitchens(id);
    await deps.control.deleteOrganisation(id);
    for (const k of kitchens) deps.directory.invalidate(k.slug);
  };

  /** At most a few at once, so a long list of kitchens does not open a long list of connections. */
  const inBatches = async <T, U>(items: T[], size: number, fn: (x: T) => Promise<U>) => {
    const out: U[] = [];
    for (let i = 0; i < items.length; i += size)
      out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
    return out;
  };

  const organisationView = async (id: string): Promise<OrganisationDto> => {
    const org = must(await deps.control.organisation(id));
    const kitchens = await inBatches(
      await deps.control.organisationKitchens(id),
      4,
      async (row): Promise<OrganisationKitchenDto> => {
        const base = {
          slug: row.slug,
          name: row.displayName,
          state: row.state as "ACTIVE" | "MIGRATING" | "MOVED",
        };
        if (row.state === "MOVED") return { ...base, totals: null, unavailable: "moved" };
        try {
          const handle = await deps.directory.byId(row.id);
          if (!handle) return { ...base, totals: null, unavailable: "unreadable" };
          // Reading a kitchen is a request to it, and counts against its day like any other.
          const verdict = await deps.gate.admit({ id: row.id, limits: handle.info.limits });
          if (!verdict.allowed) return { ...base, totals: null, unavailable: "busy" };
          return { ...base, totals: await handle.service.totals(), unavailable: null };
        } catch {
          return { ...base, totals: null, unavailable: "unreadable" };
        }
      },
    );
    return {
      organisation: org,
      members: await deps.control.organisationMembers(id),
      kitchens,
    };
  };

  app.get("/api/organisations", async (c) => {
    const a = needAccount(c);
    return c.json({ organisations: await deps.control.organisationsOf(a.id) });
  });

  app.post("/api/organisations", async (c) => {
    const a = needAccount(c);
    if (config.dedicated && !isOperator(a))
      throw forbidden("This instance is private. Ask whoever runs it to start an organisation.");
    const b = await parse(c, CreateOrganisation);
    if ((await deps.control.organisationsOf(a.id)).length >= MAX_ORGANISATIONS)
      throw invalid(`You can be in the head office of at most ${MAX_ORGANISATIONS} organisations.`);
    const made = await deps.control.createOrganisation(a.id, b.name);
    await deps.control.event("organisation_created", null, { organisation: made.id });
    return c.json(made, 201);
  });

  app.get("/api/organisations/:id", async (c) => {
    const { id } = await headOffice(c);
    return c.json(await organisationView(id));
  });

  app.post("/api/organisations/:id/kitchens", async (c) => {
    const { a, id } = await headOffice(c);
    const b = await parse(c, OrganisationKitchen);
    const row = await deps.control.workspaceBySlug(b.slug);
    // Someone who is not that kitchen's admin cannot tell whether it exists.
    if (!row || !(await deps.control.rolesOf(a.id, row.id)).includes("admin"))
      throw forbidden(
        "You can add a kitchen you are the admin of. For another, make a link and ask its admin to use it.",
      );
    if (row.state !== "ACTIVE") throw invalid("Only a kitchen that is open can share its totals.");
    const made = await deps.control.attachKitchen(row.id, id, a.id);
    if (made === "other")
      throw new ApiError(
        409,
        "conflict",
        "That kitchen already shares its totals with another organisation. Its admin can stop that first.",
      );
    if (made === "attached")
      await deps.control.event("organisation_kitchen_added", row.id, { organisation: id });
    deps.directory.invalidate(row.slug);
    return c.json({ slug: row.slug, name: row.displayName }, made === "attached" ? 201 : 200);
  });

  app.delete("/api/organisations/:id/kitchens/:slug", async (c) => {
    const { id } = await headOffice(c);
    const row = await deps.control.workspaceBySlug(c.req.param("slug") ?? "");
    if (!row || !(await deps.control.detachKitchen(row.id, id)))
      throw new ApiError(404, "not_found", "That kitchen does not share its totals with you.");
    await deps.control.event("organisation_kitchen_removed", row.id, {
      organisation: id,
      by: "head_office",
    });
    deps.directory.invalidate(row.slug);
    return c.body(null, 204);
  });

  app.post("/api/organisations/:id/join-links", async (c) => {
    const { id } = await headOffice(c);
    const token = await deps.signer.sign({ k: "org-join", o: id }, JOIN_TTL, deps.now());
    return c.json({ token, expiresInDays: JOIN_TTL / 86400 });
  });

  // A person joins the head office by a link and their own choice. Asking for an email instead would tell whoever
  // starts an organisation which addresses have an account here.
  app.post("/api/organisations/:id/invites", async (c) => {
    const { a, id } = await headOffice(c);
    const token = newToken();
    const expiresAt = new Date(deps.now().getTime() + JOIN_TTL * 1000);
    await deps.control.createOrganisationInvite({
      organisationId: id,
      tokenHash: await tokenHash(token),
      expiresAt,
      createdBy: a.id,
    });
    return c.json(
      { link: `${config.appOrigin}/join-office#${token}`, expiresAt: expiresAt.toISOString() },
      201,
    );
  });

  app.post("/api/organisations/join", async (c) => {
    const a = needAccount(c);
    const b = await parse(c, JoinHeadOffice);
    const hash = await tokenHash(b.token);
    const gone = () =>
      new ApiError(410, "invite_invalid", "That link is no longer valid. Ask for a new one.");
    const org = await deps.control.organisationInvited(hash);
    if (!org) throw gone();
    // Someone who is in it already does not use the link up.
    const already = await deps.control.isOrganisationMember(org.id, a.id);
    if (!already && b.confirm) {
      if (!(await deps.control.acceptOrganisationInvite(hash, a.id))) throw gone();
      await deps.control.event("organisation_member_added", null, { organisation: org.id });
    }
    return c.json({ organisation: org, joined: already || b.confirm });
  });

  // Anyone in the head office may end the organisation. Its kitchens are not touched: they stop sharing their totals
  // (the organisation was the only thing that received them) and carry on as they were.
  app.delete("/api/organisations/:id", async (c) => {
    const { id } = await headOffice(c);
    await endOrganisation(id);
    await deps.control.event("organisation_deleted", null, { organisation: id });
    return c.body(null, 204);
  });

  app.delete("/api/organisations/:id/members/:accountId", async (c) => {
    const { id } = await headOffice(c);
    const target = c.req.param("accountId") ?? "";
    if (!UUID.test(target) || !(await deps.control.isOrganisationMember(id, target)))
      throw new ApiError(404, "not_found", "That person is not in the head office.");
    if (!(await deps.control.removeOrganisationMember(id, target)))
      throw new ApiError(
        409,
        "conflict",
        "An organisation needs at least one person in its head office.",
      );
    await deps.control.event("organisation_member_removed", null, { organisation: id });
    return c.body(null, 204);
  });

  // --- OAuth: an app asks a person for a kitchen, a role and some permissions -------------------------------

  const oauthJson = (c: Context, body: object, status: 200 | 201 | 400 | 401 | 429 = 200) => {
    c.header("cache-control", "no-store");
    c.header("pragma", "no-cache");
    return c.json(body, status);
  };
  const oauthError = (
    c: Context,
    error: string,
    description: string,
    status: 400 | 401 | 429 = 400,
  ) => oauthJson(c, { error, error_description: description }, status);

  app.get("/.well-known/oauth-protected-resource", (c) =>
    c.json(protectedResourceMetadata(config.appOrigin)),
  );
  app.get("/.well-known/oauth-protected-resource/mcp", (c) =>
    c.json(protectedResourceMetadata(config.appOrigin)),
  );
  app.get("/.well-known/oauth-authorization-server", (c) =>
    c.json(authorizationServerMetadata(config.appOrigin)),
  );

  /** A form (or a JSON object of strings) that a client sends to the token, registration and revocation endpoints. */
  const readForm = async (c: Context): Promise<URLSearchParams> => {
    const text = new TextDecoder().decode(await readBytes(c, 16_384));
    if ((c.req.header("content-type") ?? "").includes("application/json")) {
      const o = JSON.parse(text) as Record<string, unknown>;
      return new URLSearchParams(
        Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
      );
    }
    return new URLSearchParams(text);
  };

  // Dynamic client registration (RFC 7591), for public clients only. What the app says it is called is its own say-so.
  app.post("/oauth/register", async (c) => {
    if (deps.gate.throttle("oauth-register") !== null)
      return oauthError(
        c,
        "temporarily_unavailable",
        "Too many registrations. Try again soon.",
        429,
      );
    let b: Record<string, unknown>;
    try {
      b = JSON.parse(new TextDecoder().decode(await readBytes(c, 16_384)));
      if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("not an object");
    } catch {
      return oauthError(
        c,
        "invalid_client_metadata",
        "Send the client’s metadata as a JSON object.",
      );
    }
    const uris = b.redirect_uris;
    if (!Array.isArray(uris) || uris.length < 1 || uris.length > 5)
      return oauthError(c, "invalid_redirect_uri", "Give one to five redirect_uris.");
    for (const u of uris) {
      const why = redirectProblem(u);
      if (why) return oauthError(c, "invalid_redirect_uri", why);
    }
    if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== "none")
      return oauthError(
        c,
        "invalid_client_metadata",
        "Only public clients are registered here: token_endpoint_auth_method must be none.",
      );
    const grants = b.grant_types ?? ["authorization_code"];
    if (
      !Array.isArray(grants) ||
      !grants.includes("authorization_code") ||
      !grants.every((g) => g === "authorization_code" || g === "refresh_token")
    )
      return oauthError(
        c,
        "invalid_client_metadata",
        "grant_types may be authorization_code and refresh_token, and must include authorization_code.",
      );
    const responses = b.response_types ?? ["code"];
    if (!Array.isArray(responses) || responses.length !== 1 || responses[0] !== "code")
      return oauthError(c, "invalid_client_metadata", 'response_types must be ["code"].');
    // Registrations nobody used run out; and only so many may wait at once.
    await deps.control.sweepOauth();
    if ((await deps.control.countUnusedOauthClients()) >= MAX_UNUSED_REGISTRATIONS)
      return oauthError(
        c,
        "temporarily_unavailable",
        "Too many registrations are waiting. Try again later.",
        429,
      );
    const made = await deps.control.createOauthClient({
      name: cleanClientName(b.client_name),
      redirectUris: [...new Set(uris as string[])],
      expiresAt: new Date(deps.now().getTime() + REGISTRATION_TTL_SECONDS * 1000),
    });
    return oauthJson(
      c,
      {
        client_id: made.id,
        client_id_issued_at: Math.floor(new Date(made.createdAt).getTime() / 1000),
        client_name: made.name,
        redirect_uris: made.redirectUris,
        token_endpoint_auth_method: "none",
        grant_types: grants,
        response_types: ["code"],
        scope: SCOPE,
      },
      201,
    );
  });

  const AUTHORIZATION_PARAMS = [
    "response_type",
    "client_id",
    "redirect_uri",
    "code_challenge",
    "code_challenge_method",
    "state",
    "resource",
    "scope",
  ] as const;

  /** An app a request names: what it calls itself and where it may be sent back to. */
  interface NamedClient {
    name: string;
    redirectUris: string[];
    /** Its row, when it has one: a registered client always, one made from a document once a person has let it in. */
    rowId?: string;
    /** The address of its document, for a client that is named by one. */
    address?: string;
  }
  const documents = new Map<string, { at: number; doc: ClientDocument }>();

  /**
   * The client a `client_id` names: one registered here, or one whose id is the address of its document, which is
   * fetched (and kept for a couple of minutes) and judged. A document that is not good, or not there, is a problem
   * said in words, never a reason to go anywhere.
   */
  const clientNamed = async (ref: string): Promise<NamedClient | string> => {
    if (UUID.test(ref)) {
      const row = await deps.control.oauthClient(ref);
      return row ? { ...row, rowId: row.id } : "This app is not known here.";
    }
    if (!isDocumentAddress(ref)) return "This app is not known here.";
    const now = deps.now().getTime();
    let kept = documents.get(ref);
    if (!kept || now - kept.at > DOCUMENT_CACHE_SECONDS * 1000) {
      if (documents.size > 200) documents.clear();
      // Anyone may ask this server to fetch an address: not faster than the registrations are.
      if (deps.gate.throttle("oauth-document") !== null)
        return "Too many apps are being checked. Try again soon.";
      try {
        kept = {
          at: now,
          doc: await fetchClientDocument(ref, {
            fetch: deps.platform.fetch,
            resolve: deps.resolveHost,
          }),
        };
      } catch (e) {
        if (e instanceof ClientDocumentError) return e.message;
        throw e;
      }
      documents.set(ref, kept);
    }
    const row = await deps.control.oauthClientByUrl(ref);
    return { ...kept.doc, rowId: row?.id, address: ref };
  };

  /** A client a person has let in, by the id it uses with the token endpoint: from the database alone, never from a fetch. */
  const clientKnown = async (ref: string) => {
    if (UUID.test(ref)) return deps.control.oauthClient(ref);
    return isDocumentAddress(ref) ? deps.control.oauthClientByUrl(ref) : undefined;
  };

  /** An authorization request, judged against the client it names. */
  const judge = async (
    get: (name: string) => string | undefined,
  ): Promise<ParsedAuthorization & { client?: NamedClient }> => {
    const named = await clientNamed(get("client_id") ?? "");
    if (typeof named === "string") return { ok: false, error: "invalid_client", message: named };
    if ((get("state") ?? "").length > 1024)
      return { ok: false, error: "invalid_request", message: "The state is too long." };
    return { ...(await parseAuthorization(get, named.redirectUris, resource)), client: named };
  };

  // Where the app sends the person. Anything wrong with the client or its address is shown here, never followed; any
  // other fault goes back to the app as OAuth says. A person who is not signed in signs in first, then comes back.
  app.get("/oauth/authorize", async (c) => {
    const parsed = await judge((n) => c.req.query(n));
    if (!parsed.ok) {
      if (parsed.redirect)
        return c.redirect(
          backTo(
            parsed.redirect.uri,
            parsed.redirect.state,
            { error: parsed.error, error_description: parsed.message },
            config.appOrigin,
          ),
          302,
        );
      throw invalid(parsed.message);
    }
    const kept = new URLSearchParams();
    for (const n of AUTHORIZATION_PARAMS) {
      const v = c.req.query(n);
      if (v !== undefined) kept.set(n, v);
    }
    const consent = `/app/oauth/consent?${kept}`;
    return c.redirect(
      c.get("account") ? consent : `/signin?next=${encodeURIComponent(consent)}`,
      302,
    );
  });

  // What the consent page shows: the app and the person's own kitchens and roles, and nothing else.
  app.get("/api/oauth/consent", async (c) => {
    const a = needAccount(c);
    const parsed = await judge((n) => c.req.query(n));
    if (!parsed.ok) throw invalid(parsed.message);
    const client = must(parsed.client);
    const mine = await deps.control.workspacesOf(a.id);
    return c.json({
      client: { name: client.name, redirectHost: redirectHost(parsed.request.redirectUri) },
      kitchens: mine
        .filter((m) => m.workspace.state === "ACTIVE")
        .map((m) => ({ slug: m.workspace.slug, name: m.workspace.displayName, roles: m.roles })),
    });
  });

  app.post("/api/oauth/consent", async (c) => {
    const a = needAccount(c);
    const b = await parse(c, OauthDecision);
    const parsed = await judge((n) => (b.request as Record<string, string | undefined>)[n]);
    if (!parsed.ok) throw invalid(parsed.message);
    const req = parsed.request;
    if (b.decision === "deny")
      return c.json({
        redirectTo: backTo(
          req.redirectUri,
          req.state,
          { error: "access_denied", error_description: "The person did not allow it." },
          config.appOrigin,
        ),
      });
    if (!b.slug || !b.role || !b.permissions)
      throw invalid("Choose a kitchen, a role and what to allow.");
    // Only the person's own kitchens and roles, and a role they hold now: asked of the kitchen itself.
    const kitchen = (await deps.control.workspacesOf(a.id)).find(
      (m) => m.workspace.slug === b.slug && m.workspace.state === "ACTIVE",
    );
    const handle = kitchen ? await deps.directory.bySlug(b.slug) : undefined;
    if (!kitchen || !handle || !kitchen.roles.includes(b.role))
      throw forbidden("You are not in that role in that kitchen.");
    if (!(await resolveActors(handle.appDb, a.id)).some((x) => x.role === b.role))
      throw forbidden("You are not in that role in that kitchen.");
    const permissions = permissionsFor(b.role, b.permissions);
    if (!permissions) throw invalid("That role cannot give one of those permissions.");
    if ((await deps.control.countActiveOauthGrants(a.id, handle.row.id)) >= MAX_ACTIVE_GRANTS)
      throw invalid(
        `You can have ${MAX_ACTIVE_GRANTS} connected apps here at once. Take one away that you no longer use.`,
      );
    // An app named by its document is kept the first time a person lets it in, as the document says it is now.
    const named = must(parsed.client);
    const clientRowId =
      named.rowId ??
      (
        await deps.control.keepOauthClientFromDocument({
          url: must(named.address),
          name: named.name,
          redirectUris: named.redirectUris,
        })
      ).id;
    const code = newCode();
    await deps.control.sweepOauth();
    await deps.control.createOauthCode({
      codeHash: await hashSecret(code),
      clientId: clientRowId,
      accountId: a.id,
      workspaceId: handle.row.id,
      role: b.role,
      permissions,
      resource: req.resource,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      expiresAt: new Date(deps.now().getTime() + CODE_TTL_SECONDS * 1000),
    });
    await deps.control.keepOauthClient(clientRowId);
    return c.json({ redirectTo: backTo(req.redirectUri, req.state, { code }, config.appOrigin) });
  });

  /** A new access token and refresh token, with what is kept of them. */
  const newPair = async () => {
    const access = newAccessToken();
    const refresh = newRefreshToken();
    const now = deps.now().getTime();
    return {
      access,
      refresh,
      stored: {
        accessHash: await hashSecret(access),
        accessExpires: new Date(now + ACCESS_TTL_SECONDS * 1000),
        refreshHash: await hashSecret(refresh),
        refreshExpires: new Date(now + REFRESH_TTL_SECONDS * 1000),
      },
    };
  };
  const tokenAnswer = (c: Context, pair: { access: string; refresh: string }) =>
    oauthJson(c, {
      access_token: pair.access,
      token_type: "Bearer",
      expires_in: ACCESS_TTL_SECONDS,
      refresh_token: pair.refresh,
      scope: SCOPE,
    });

  app.post("/oauth/token", async (c) => {
    let form: URLSearchParams;
    try {
      form = await readForm(c);
    } catch {
      return oauthError(c, "invalid_request", "Send the request as a form.");
    }
    const clientId = form.get("client_id") ?? "";
    const client = await clientKnown(clientId);
    if (!client) return oauthError(c, "invalid_client", "This app is not known here.", 401);
    const asked = form.get("resource");
    if (asked !== null && asked !== resource)
      return oauthError(c, "invalid_target", `The resource must be ${resource}.`);
    const type = form.get("grant_type");

    if (type === "authorization_code") {
      const code = form.get("code") ?? "";
      const verifier = form.get("code_verifier") ?? "";
      const redirectUri = form.get("redirect_uri") ?? "";
      if (!looksLikeCode(code) || !verifier)
        return oauthError(c, "invalid_grant", "That code, or its verifier, is not good.");
      const pair = await newPair();
      const done = await deps.control.exchangeOauthCode(
        await hashSecret(code),
        async (row) =>
          row.clientId === client.id &&
          row.redirectUri === redirectUri &&
          row.resource === resource &&
          (await verifierMatches(verifier, row.codeChallenge)),
        pair.stored,
      );
      if (done.status === "reused") {
        // A code is used once. One that comes again was stolen or replayed: what it made is ended.
        if (done.grantId) {
          await deps.control.revokeOauthGrant(done.grantId);
          await deps.control.event("oauth_code_reused", null, { grant: done.grantId });
        }
        return oauthError(c, "invalid_grant", "That code was already used.");
      }
      if (done.status !== "ok")
        return oauthError(c, "invalid_grant", "That code, or its verifier, is not good.");
      await deps.control.event("oauth_grant_made", done.grant.workspaceId, {
        grant: done.grant.id,
        role: done.grant.role,
      });
      return tokenAnswer(c, pair);
    }

    if (type === "refresh_token") {
      const refresh = form.get("refresh_token") ?? "";
      if (!looksLikeRefreshToken(refresh))
        return oauthError(c, "invalid_grant", "That refresh token is not good.");
      const pair = await newPair();
      const done = await deps.control.rotateOauthRefresh(
        await hashSecret(refresh),
        client.id,
        pair.stored,
      );
      if (done.status === "reused") {
        // A refresh token is used once. One that comes again means two holders: the whole grant ends.
        await deps.control.revokeOauthGrant(done.grantId);
        await deps.control.event("oauth_refresh_reused", null, { grant: done.grantId });
        return oauthError(c, "invalid_grant", "That refresh token was already used.");
      }
      if (done.status !== "ok")
        return oauthError(c, "invalid_grant", "That refresh token is not good.");
      return tokenAnswer(c, pair);
    }
    return oauthError(
      c,
      "unsupported_grant_type",
      "grant_type must be authorization_code or refresh_token.",
    );
  });

  // Handing a token back (RFC 7009) ends the whole grant, access and refresh tokens alike. It answers 200 for any token.
  app.post("/oauth/revoke", async (c) => {
    let form: URLSearchParams;
    try {
      form = await readForm(c);
    } catch {
      return oauthError(c, "invalid_request", "Send the request as a form.");
    }
    const token = form.get("token") ?? "";
    if (looksLikeAccessToken(token) || looksLikeRefreshToken(token)) {
      const found = await deps.control.oauthGrantOfToken(await hashSecret(token));
      const asked = form.get("client_id");
      const client = asked === null ? undefined : await clientKnown(asked);
      if (found && (asked === null || client?.id === found.clientId))
        await deps.control.revokeOauthGrant(found.grantId);
    }
    return c.body(null, 200);
  });

  // --- inside a workspace ------------------------------------------------

  const w = new Hono<{ Variables: Vars }>();

  const resource = mcpUrl(config.appOrigin);

  /** What a request carries as `Authorization: Bearer`: undefined when there is no such header. */
  const bearerOf = (c: Context): string | undefined => {
    const header = c.req.header("authorization");
    return header === undefined ? undefined : (/^Bearer (\S+)$/i.exec(header)?.[1] ?? "");
  };

  /**
   * Who a request came as, if it came with a key or an access token: a bad one is refused and never taken for a
   * session. An access token is good only for the audience it was made for (this server's MCP address), and only
   * while its grant stands.
   */
  const keyOf = async (c: Context<{ Variables: Vars }>): Promise<Agent | null> => {
    const token = bearerOf(c);
    if (token === undefined) return null;
    const refused = () =>
      new ApiError(
        401,
        "bad_key",
        "That key was not accepted. It may be wrong, or it may have ended.",
      );
    if (looksLikeAgentToken(token)) {
      const key = await deps.control.agentKeyByHash(await hashAgentToken(token));
      if (!key) throw refused();
      return {
        kind: "key",
        id: key.id,
        label: key.name,
        accountId: key.accountId,
        email: key.email,
        displayName: key.displayName,
        workspaceId: key.workspaceId,
        role: key.role,
        scopes: key.scopes,
        permissions: [],
      };
    }
    if (looksLikeAccessToken(token)) {
      const grant = await deps.control.oauthAccessByHash(await hashSecret(token));
      if (!grant || grant.resource !== resource) throw refused();
      return {
        kind: "oauth",
        id: grant.id,
        label: grant.clientName,
        accountId: grant.accountId,
        email: grant.email,
        displayName: grant.displayName,
        workspaceId: grant.workspaceId,
        role: grant.role,
        scopes: [],
        permissions: grant.permissions,
      };
    }
    throw refused();
  };

  /** The body of a request as JSON without taking it from the handler that reads it, or undefined when it is not JSON. */
  const peekJson = async (c: Context): Promise<unknown> => {
    try {
      return JSON.parse(
        new TextDecoder().decode(await readBytes(c, MAX_JSON_BYTES, c.req.raw.clone())),
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 413) throw e;
      return undefined;
    }
  };

  w.use("*", async (c, next) => {
    const slug = c.req.param("slug") ?? "";
    const key = await keyOf(c);
    // An agent is held to its scopes, and a connected app to its permissions, before anything else is spent on it.
    if (key?.kind === "key") {
      const route = routeFor(c.req.method, c.req.path);
      if (!route?.scope) throw forbidden("An agent cannot do that: it stays with a person.");
      if (!key.scopes.includes(route.scope))
        throw forbidden(`This key does not have the ${route.scope} scope.`);
    } else if (key) {
      const need = routeFor(c.req.method, c.req.path)?.need;
      if (!need) throw forbidden("An app you connected cannot do that: it stays with a person.");
      const met = needMet(
        need,
        new Set(key.permissions),
        typeof need === "object" && !Array.isArray(need) ? await peekJson(c) : undefined,
      );
      if (!met.ok) {
        const what = ROLE_ACTIONS.find((a) => a.id === met.missing)?.what;
        throw forbidden(
          what
            ? `${key.label} was not allowed to do that. It needs: “${what}”.`
            : `${key.label} was not allowed to do that.`,
        );
      }
    }
    const account = key
      ? { id: key.accountId, email: key.email, name: key.displayName }
      : needAccount(c);
    const handle = await deps.directory.bySlug(slug);
    // A key or a token is for one kitchen, and does not say whether another exists.
    if (key && (!handle || key.workspaceId !== handle.row.id))
      throw new ApiError(
        401,
        "bad_key",
        "That key was not accepted. It may be wrong, or it may have ended.",
      );
    if (!handle) throw new ApiError(404, "not_found", "There is no such workspace.");
    if (handle.row.state === "WIPING")
      throw new ApiError(410, "gone", "This workspace has been deleted.");

    const verdict = await deps.gate.admit(
      { id: handle.row.id, limits: handle.info.limits },
      {
        // Taking a copy of your own data, and handing older months over (the way out of a full kitchen), are
        // promises: they are counted and rate limited, and never turned away for the day's budget.
        essential:
          (c.req.method === "GET" && c.req.path.endsWith("/export")) ||
          /^\/retention(\/|$)/.test(c.req.path.slice(c.req.path.indexOf("/", "/api/w/".length))),
      },
    );
    if (!verdict.allowed) {
      c.header("retry-after", String(verdict.retryAfterSeconds));
      throw new ApiError(
        429,
        verdict.reason === "rate" ? "rate_limited" : "budget_reached",
        verdict.reason === "rate"
          ? "Slow down a little."
          : "This workspace has used its requests for today. They start again at midnight UTC.",
      );
    }

    const cacheKey = `${handle.row.id}|${account.id}`;
    let hit = actorCache.get(cacheKey);
    // A connected app is checked against the kitchen on every request: a role that ended or a person who was
    // disabled stops it at once, not within the minute that a signed-in page may go on.
    if (!hit || key?.kind === "oauth" || deps.now().getTime() - hit.at > 60_000) {
      const actors = await resolveActors(handle.appDb, account.id);
      hit = { at: deps.now().getTime(), actors };
      // "Not a member" is not remembered: someone who looked before accepting an invitation is let in at once.
      if (actors.length > 0) actorCache.set(cacheKey, hit);
      else actorCache.delete(cacheKey);
    }
    if (hit.actors.length === 0) throw forbidden("You are not a member of this workspace.");
    const held = ROLE_ORDER.filter((r) => must(hit).actors.some((x) => x.role === r));
    let roles = held;
    let actor: Actor;
    if (key) {
      // As the person it is for, in the one role it names, and nothing it was not given.
      const as = hit.actors.find((x) => x.role === key.role);
      if (!as) throw forbidden("The person this key is for is no longer in that role here.");
      roles = [key.role];
      actor = { ...as, via: { agent: { id: key.id, name: key.label } } };
      c.set("agent", key);
      c.set("account", account);
      if (key.kind === "key") await deps.control.touchAgentKey(key.id);
      else await deps.control.touchOauthGrant(key.id);
    } else {
      const wanted = c.req.header("x-acting-as");
      actor =
        hit.actors.find((x) => x.role === wanted) ??
        must(hit.actors.find((x) => x.role === held[0]));
    }
    // A kitchen that does not track money has no prices, claims or settlements to ask about. This is said
    // to its own members only, and after the key (if any) has been held to its scopes.
    if (!handle.info.moneyEnabled && routeFor(c.req.method, c.req.path)?.op.money) throw noMoney();
    c.set("handle", handle);
    c.set("actor", actor);
    c.set("roles", roles);
    const viewing = c.req.header("x-patch-as");
    c.set("viewer", key || !viewing ? null : (hit.actors.find((x) => x.role === viewing) ?? null));
    await next();
  });

  const svc = (c: Context<{ Variables: Vars }>) => c.get("handle").service;
  const who = (c: Context<{ Variables: Vars }>) => c.get("actor");

  /**
   * The answer to a save. A page that sends `x-want-patch: 1` is given, beside the save's own result, the kitchen as
   * it now stands (`patch`, what `GET /bootstrap` would say), so that it need not ask again: a save is one request
   * and not two. A save that has nothing to say (204) says `{ patch }` then. Anyone else, an agent or a script,
   * is answered as before.
   */
  const saved = async (
    c: Context<{ Variables: Vars }>,
    result: object | undefined,
    status: 200 | 201 | 204 = 200,
  ) => {
    if (c.req.header("x-want-patch") !== "1")
      return result === undefined ? c.body(null, status as 204) : c.json(result, status as 200);
    // The save is done: if the kitchen cannot be read just now, `patch: null` tells the page to ask again.
    const patchAt = Date.now();
    const patch = await svc(c)
      .bootstrap(c.get("viewer") ?? who(c), c.get("roles"))
      .catch(() => null);
    return c.json({ ...(result ?? {}), patch, patchAt }, status === 204 ? 200 : (status as 200));
  };

  w.get("/bootstrap", async (c) => {
    const boot = await svc(c).bootstrap(who(c), c.get("roles"));
    // Everyone in a kitchen is told who receives its totals. The name comes with the kitchen's own record,
    // so a kitchen that shares nothing is asked about nothing.
    const name = c.get("handle").row.organisationName;
    return c.json({ ...boot, organisation: name ? { name } : null });
  });

  // --- keys for AI agents: a person's own business, and never an agent's --------------------

  w.get("/agents", async (c) => {
    const account = needAccount(c);
    const admin = who(c).role === "admin";
    const row = c.get("handle").row;
    const keys = admin
      ? await deps.control.agentKeysIn(row.id)
      : await deps.control.agentKeysOf(account.id, row.id);
    return c.json({
      keys: keys.map((k) => ({
        id: k.id,
        name: k.name,
        role: k.role,
        scopes: k.scopes,
        createdAt: k.createdAt,
        expiresAt: k.expiresAt,
        lastUsedAt: k.lastUsedAt,
        revokedAt: k.revokedAt,
        mine: k.accountId === account.id,
        ...("ownerEmail" in k && k.accountId !== account.id ? { ownerEmail: k.ownerEmail } : {}),
      })),
    });
  });

  w.post("/agents", async (c) => {
    const account = needAccount(c);
    const b = await parse(c, CreateAgentKey);
    // There is nothing for the claims scope to do in a kitchen that has no claims.
    if (!c.get("handle").info.moneyEnabled && b.scopes.includes("claims"))
      throw new ApiError(
        422,
        "money_not_tracked",
        "This kitchen does not track money, so a key cannot have the claims scope.",
      );
    const row = c.get("handle").row;
    if ((await deps.control.countActiveAgentKeys(account.id, row.id)) >= MAX_ACTIVE_KEYS)
      throw invalid(
        `You can have ${MAX_ACTIVE_KEYS} keys for agents here at once. End one you no longer use.`,
      );
    const token = newAgentToken();
    const scopes = ["read", ...b.scopes] as AgentKeyRow["scopes"];
    const made = await deps.control.createAgentKey({
      accountId: account.id,
      workspaceId: row.id,
      role: who(c).role,
      name: b.name,
      scopes,
      tokenHash: await hashAgentToken(token),
      expiresAt: new Date(deps.now().getTime() + (b.days ?? DEFAULT_KEY_DAYS) * 86_400_000),
    });
    await deps.control.event("agent_key_made", row.id, { key: made.id, role: made.role });
    return c.json(
      {
        id: made.id,
        name: made.name,
        role: made.role,
        scopes: made.scopes,
        expiresAt: made.expiresAt,
        token,
      },
      201,
    );
  });

  w.delete("/agents/:id", async (c) => {
    const account = needAccount(c);
    const row = c.get("handle").row;
    const id = c.req.param("id") ?? "";
    const ended =
      UUID.test(id) &&
      (await deps.control.revokeAgentKey(
        id,
        row.id,
        who(c).role === "admin" ? undefined : account.id,
      ));
    if (!ended) throw new ApiError(404, "not_found", "There is no such key, or it has ended.");
    await deps.control.event("agent_key_ended", row.id, { key: id });
    return c.body(null, 204);
  });

  // --- apps connected through OAuth: a person's own business, and never an app's --------------

  w.get("/connected-apps", async (c) => {
    const account = needAccount(c);
    const admin = who(c).role === "admin";
    const row = c.get("handle").row;
    const grants = admin
      ? await deps.control.oauthGrantsIn(row.id)
      : await deps.control.oauthGrantsOf(account.id, row.id);
    return c.json({
      apps: grants.map((g) => ({
        id: g.id,
        name: g.clientName,
        role: g.role,
        permissions: g.permissions,
        createdAt: g.createdAt,
        lastUsedAt: g.lastUsedAt,
        revokedAt: g.revokedAt,
        mine: g.accountId === account.id,
        ...("ownerEmail" in g && g.accountId !== account.id ? { ownerEmail: g.ownerEmail } : {}),
      })),
    });
  });

  w.delete("/connected-apps/:id", async (c) => {
    const account = needAccount(c);
    const row = c.get("handle").row;
    const id = c.req.param("id") ?? "";
    const ended =
      UUID.test(id) &&
      (await deps.control.revokeOauthGrant(id, {
        workspaceId: row.id,
        accountId: who(c).role === "admin" ? undefined : account.id,
      }));
    if (!ended) throw new ApiError(404, "not_found", "There is no such app, or it has ended.");
    await deps.control.event("oauth_grant_ended", row.id, { grant: id });
    return c.body(null, 204);
  });

  // The kitchen's own side of sharing its totals: only its admin starts or stops it.
  w.post("/organisation", async (c) => {
    if (who(c).role !== "admin") throw forbidden("Only the admin can do that.");
    const b = await parse(c, JoinOrganisation);
    const token = await deps.signer.verify<{ k?: string; o?: string }>(b.token, deps.now());
    const org =
      token?.k === "org-join" && token.o && UUID.test(token.o)
        ? await deps.control.organisation(token.o)
        : undefined;
    if (!org)
      throw new ApiError(410, "invite_invalid", "That link has expired or is not one of ours.");
    const row = c.get("handle").row;
    if (!b.confirm) return c.json({ organisation: { name: org.name }, shared: false });
    if (row.state !== "ACTIVE") throw invalid("Only a kitchen that is open can share its totals.");
    const made = await deps.control.attachKitchen(row.id, org.id, must(c.get("account")).id);
    if (made === "other")
      throw new ApiError(
        409,
        "conflict",
        "This kitchen already shares its totals with another organisation. Stop that first.",
      );
    if (made === "attached")
      await deps.control.event("organisation_kitchen_added", row.id, {
        organisation: org.id,
        by: "kitchen",
      });
    deps.directory.invalidate(row.slug);
    return c.json({ organisation: { name: org.name }, shared: true });
  });

  w.delete("/organisation", async (c) => {
    if (who(c).role !== "admin") throw forbidden("Only the admin can do that.");
    const row = c.get("handle").row;
    const org = await deps.control.organisationOfWorkspace(row.id);
    if (!org || !(await deps.control.detachKitchen(row.id)))
      throw new ApiError(404, "not_found", "This kitchen is not sharing its totals.");
    await deps.control.event("organisation_kitchen_removed", row.id, {
      organisation: org.id,
      by: "kitchen",
    });
    deps.directory.invalidate(row.slug);
    return c.body(null, 204);
  });

  // The invitations that have a link out and are neither used nor expired, so the people list can say "Link made".
  w.get("/people/invites", async (c) => {
    if (!c.get("roles").includes("admin")) throw forbidden("Only an admin can do that.");
    const found = await deps.control.pendingInvites(c.get("handle").row.id);
    return c.json(
      found.map((i) => ({ personId: i.personId, email: i.email, expiresAt: i.expiresAt })),
    );
  });
  w.get("/people/:id/roles", async (c) =>
    c.json({ roles: await svc(c).rolesOf(who(c), c.req.param("id")) }),
  );
  const rolesChanged = async (c: Context<{ Variables: Vars }>, roles: Role[]) => {
    const workspaceId = c.get("handle").row.id;
    await deps.control.syncMemberships(workspaceId, c.req.param("id") ?? "", roles);
    // What the kitchen holds for people is remembered for a minute; a change of roles must show at once.
    for (const key of actorCache.keys())
      if (key.startsWith(`${workspaceId}|`)) actorCache.delete(key);
  };
  w.put("/people/:id/roles", async (c) => {
    const b = await parse(c, SetRoles);
    await svc(c).setRoles(who(c), c.req.param("id"), b.roles);
    await rolesChanged(c, b.roles);
    return saved(c, undefined, 204);
  });
  w.post("/people", async (c) => {
    const b = await parse(c, CreatePerson);
    return saved(c, await svc(c).createPerson(who(c), b), 201);
  });
  w.patch("/people/:id", async (c) => {
    const b = await parse(c, UpdatePerson);
    await svc(c).updatePerson(who(c), c.req.param("id"), b);
    if (b.roles) await rolesChanged(c, b.roles);
    return saved(c, undefined, 204);
  });
  // Many people at once: JSON rows, or a text/csv body with the mode and dryRun in the query. Both are read up to
  // a megabyte, and both pass the same gate as any other request of the kitchen.
  w.post("/people/import", async (c) => {
    if (who(c).role !== "admin") throw forbidden("Only the admin can do that.");
    if ((c.req.header("content-type") ?? "").toLowerCase().startsWith("text/csv")) {
      const q = ImportPeopleQuery.parse(c.req.query());
      if (!q.mode)
        throw new ApiError(
          422,
          "invalid",
          "Say how to import: add ?mode=merge or ?mode=overwrite.",
        );
      const csv = new TextDecoder().decode(await readBytes(c, MAX_PEOPLE_IMPORT_BYTES));
      return c.json(
        await svc(c).importPeople(who(c), { mode: q.mode, dryRun: q.dryRun === "true", csv }),
      );
    }
    const b = await parse(c, ImportPeople, MAX_PEOPLE_IMPORT_BYTES);
    return c.json(await svc(c).importPeople(who(c), b));
  });
  w.post("/people/:id/invite", async (c) => {
    const b = await parse(c, InvitePerson);
    const a = needAccount(c);
    return c.json(
      await createInvite(
        deps.platform,
        c.get("handle"),
        who(c),
        asRow(a),
        c.req.param("id"),
        b.email,
      ),
      201,
    );
  });

  // Takes back the person's link, so it no longer works; a new one can be made after.
  w.delete("/people/:id/invite", async (c) => {
    if (!c.get("roles").includes("admin")) throw forbidden("Only an admin can do that.");
    needAccount(c);
    const n = await deps.control.cancelInvites(c.get("handle").row.id, c.req.param("id"));
    if (n === 0) throw new ApiError(404, "not_found", "There is no link out for that person.");
    return c.body(null, 204);
  });

  w.put("/people/:id/services", async (c) => {
    const b = await parse(c, SetEnrolments);
    await svc(c).setEnrolments(who(c), c.req.param("id"), b.services);
    return saved(c, undefined, 204);
  });

  w.get("/catalogue", async (c) => c.json(await svc(c).listCatalogue(who(c))));
  w.post("/catalogue", async (c) => {
    const b = await parse(c, CreateItem);
    return saved(c, await svc(c).addItem(who(c), b), 201);
  });
  w.patch("/catalogue/:id", async (c) => {
    const b = await parse(c, UpdateItem);
    await svc(c).updateItem(who(c), c.req.param("id"), b);
    return saved(c, undefined, 204);
  });
  w.get("/diets", async (c) => c.json(await svc(c).listDiets(who(c))));
  w.post("/diets", async (c) => {
    const b = await parse(c, CreateDiet);
    return saved(c, await svc(c).addDiet(who(c), b), 201);
  });
  w.patch("/diets/:id", async (c) => {
    const b = await parse(c, UpdateDiet);
    await svc(c).updateDiet(who(c), c.req.param("id"), b);
    return saved(c, undefined, 204);
  });
  w.get("/services", async (c) => c.json(await svc(c).listServices(who(c))));
  w.post("/services", async (c) => {
    const b = await parse(c, CreateService);
    return saved(c, await svc(c).addService(who(c), b), 201);
  });
  w.patch("/services/:id", async (c) => {
    const b = await parse(c, UpdateService);
    await svc(c).updateService(who(c), c.req.param("id"), b);
    return saved(c, undefined, 204);
  });

  w.get("/menus", async (c) => c.json(await svc(c).listMenus(who(c))));
  w.post("/menus", async (c) =>
    saved(c, await svc(c).addMenu(who(c), await parse(c, CreateMenu)), 201),
  );
  w.get("/rate-cards", async (c) => c.json(await svc(c).listRateCards(who(c))));
  w.post("/rate-cards", async (c) => {
    const b = await parse(c, CreateRateCard);
    return saved(c, await svc(c).addRateCard(who(c), b), 201);
  });
  w.put("/rate-cards/:id", async (c) => {
    const b = await parse(c, CreateRateCard);
    return saved(c, await svc(c).changeRateCard(who(c), c.req.param("id"), b));
  });
  w.delete("/rate-cards/:id", async (c) => {
    await svc(c).removeRateCard(who(c), c.req.param("id"));
    return saved(c, undefined, 204);
  });
  w.get("/policies", async (c) => c.json(await svc(c).listPolicies(who(c))));
  w.post("/policies", async (c) => {
    const b = await parse(c, CreatePolicy);
    await svc(c).addPolicy(who(c), b.billingFrom, b.doc);
    return saved(c, undefined, 201);
  });

  w.post("/holidays", async (c) => {
    const b = await parse(c, CreateHoliday);
    return saved(c, await svc(c).addHoliday(who(c), b), 201);
  });
  w.post("/holidays/bulk", async (c) => {
    const b = await parse(c, ImportHolidays);
    return saved(c, await svc(c).importHolidays(who(c), b));
  });
  w.patch("/holidays/:id", async (c) => {
    const b = await parse(c, UpdateHoliday);
    await svc(c).updateHoliday(who(c), c.req.param("id"), b);
    return saved(c, undefined, 204);
  });
  w.delete("/holidays/:id", async (c) => {
    await svc(c).deleteHoliday(who(c), c.req.param("id"));
    return saved(c, undefined, 204);
  });

  w.patch("/locale", async (c) => {
    const b = await parse(c, SetLocale);
    return saved(c, await svc(c).setLocale(who(c), b));
  });

  w.get("/history", async (c) => {
    const q = PageQuery.parse(c.req.query());
    return c.json(await svc(c).history(who(c), q));
  });
  w.get("/log", async (c) => {
    const q = LogQuery.parse(c.req.query());
    return c.json(await svc(c).listLog(who(c), q));
  });
  w.post("/log/check", async (c) =>
    c.json({ issues: await svc(c).checkLog(who(c), await parse(c, LogBody)) }),
  );
  w.post("/log", async (c) => saved(c, await svc(c).addLog(who(c), await parse(c, LogBody)), 201));
  w.post("/log/batch", async (c) => {
    const b = await parse(c, LogBatch);
    return saved(c, await svc(c).addLogBatch(who(c), b.entries, b.replaces), 201);
  });
  w.delete("/log/:id", async (c) => {
    await svc(c).removeLog(who(c), c.req.param("id"));
    return saved(c, undefined, 204);
  });

  w.post("/service-days", async (c) => {
    await svc(c).setRequestDay(who(c), await parse(c, ServiceDay), false);
    return saved(c, undefined, 204);
  });
  w.delete("/service-days/:personId/:serviceId/:date", async (c) => {
    const p = c.req.param();
    const day = ServiceDay.parse({ personId: p.personId, serviceId: p.serviceId, date: p.date });
    await svc(c).setRequestDay(who(c), day, true);
    return saved(c, undefined, 204);
  });

  w.get("/plates", async (c) => {
    const q = PlatesQuery.parse(c.req.query());
    return c.json(await svc(c).listPlates(who(c), q.meal));
  });
  w.post("/plates", async (c) =>
    saved(c, await svc(c).addPlate(who(c), await parse(c, CreatePlate)), 201),
  );

  w.get("/specials", async (c) => {
    const q = SpecialsQuery.parse(c.req.query());
    return c.json(await svc(c).listSpecials(who(c), q));
  });
  w.post("/specials", async (c) =>
    saved(c, await svc(c).addSpecials(who(c), await parse(c, CreateSpecial)), 201),
  );
  w.patch("/specials/:id", async (c) => {
    const b = await parse(c, UpdateSpecial);
    return saved(c, await svc(c).updateSpecial(who(c), c.req.param("id"), b));
  });
  w.delete("/specials/:id", async (c) => {
    const q = DeleteSpecialQuery.parse(c.req.query());
    await svc(c).deleteSpecial(who(c), c.req.param("id"), q.force !== undefined);
    return saved(c, undefined, 204);
  });

  w.get("/standing", async (c) => {
    const q = StandingQuery.parse(c.req.query());
    return c.json(await svc(c).listStanding(who(c), q.person));
  });
  w.post("/standing", async (c) =>
    saved(c, await svc(c).addStanding(who(c), await parse(c, CreateStanding)), 201),
  );
  w.patch("/standing/:id", async (c) => {
    const b = await parse(c, EndStanding);
    return saved(c, await svc(c).endStanding(who(c), c.req.param("id"), b.to));
  });
  w.delete("/standing/:id", async (c) => {
    await svc(c).deleteStanding(who(c), c.req.param("id"));
    return saved(c, undefined, 204);
  });

  w.get("/requests", async (c) => {
    const q = RequestsQuery.parse(c.req.query());
    return c.json(await svc(c).listRequests(who(c), q.status));
  });
  w.post("/requests", async (c) =>
    saved(c, await svc(c).addRequest(who(c), await parse(c, CreateRequest)), 201),
  );
  w.post("/requests/:id/decide", async (c) => {
    const b = await parse(c, DecideRequest);
    return saved(c, await svc(c).decideRequest(who(c), c.req.param("id"), b.decision, b.note));
  });
  w.post("/requests/:id/withdraw", async (c) => {
    await svc(c).withdrawRequest(who(c), c.req.param("id"));
    return saved(c, undefined, 204);
  });
  w.post("/requests/:id/void", async (c) => {
    await svc(c).voidRequest(who(c), c.req.param("id"));
    return saved(c, undefined, 204);
  });

  w.get("/plate", async (c) => {
    const q = PlateQuery.parse(c.req.query());
    return c.json(await svc(c).plate(who(c), q));
  });
  w.get("/prep", async (c) => {
    const q = PrepQuery.parse(c.req.query());
    return c.json(await svc(c).prep(who(c), q.date));
  });

  w.get("/statements", async (c) => {
    const q = StatementsQuery.parse(c.req.query());
    return c.json(
      await svc(c).statements(who(c), Month.array().parse(q.months.split(",")), q.person),
    );
  });
  w.get("/ledger", async (c) => {
    const q = LedgerQuery.parse(c.req.query());
    return c.json(await svc(c).ledger(who(c), q.month, q.person));
  });

  w.get("/claims", async (c) => {
    const q = ClaimsQuery.parse(c.req.query());
    return c.json(await svc(c).listClaims(who(c), q.person));
  });
  w.post("/claims", async (c) => {
    const b = await parse(c, CreateClaim);
    return saved(c, await svc(c).addClaim(who(c), b), 201);
  });
  w.delete("/claims/:id", async (c) => {
    await svc(c).withdrawClaim(who(c), c.req.param("id"));
    return saved(c, undefined, 204);
  });
  w.post("/claims/:id/decision", async (c) => {
    const b = await parse(c, DecideClaim);
    await svc(c).decide(who(c), c.req.param("id"), b.decision, b.note ?? null);
    return saved(c, undefined, 201);
  });
  w.post("/claims/:id/reversal", async (c) => {
    const b = await parse(c, ReverseClaim);
    await svc(c).reverse(who(c), c.req.param("id"), b.reason);
    return saved(c, undefined, 201);
  });

  w.get("/settlements", async (c) => c.json(await svc(c).listSettlements(who(c))));
  w.post("/settlements", async (c) => {
    const b = await parse(c, CreateSettlement);
    return saved(c, await svc(c).addSettlement(who(c), b), 201);
  });

  w.post("/closes", async (c) => {
    const b = await parse(c, CloseMonth);
    return c.json(await svc(c).closeMonth(who(c), b.month, b.consumerId), 201);
  });
  w.delete("/closes/:month/:consumerId", async (c) => {
    await svc(c).reopenMonth(who(c), c.req.param("month") ?? "", c.req.param("consumerId") ?? "");
    return c.body(null, 204);
  });

  w.get("/audit", async (c) => {
    const q = PageQuery.parse(c.req.query());
    return c.json(await svc(c).audit(who(c), q));
  });

  // --- leaving: take a copy, move, or go ---------------------------------

  const needAdmin = (c: Context<{ Variables: Vars }>) => {
    if (!c.get("roles").includes("admin")) throw forbidden("Only an admin can do that.");
    return needAccount(c);
  };
  w.get("/export", async (c) => {
    needAdmin(c);
    const handle = c.get("handle");
    const owner = deps.platform.openDb(handle.dsns.owner, { ephemeral: true });
    try {
      const bundle = await exportWorkspace(owner, must(handle.cipher), {
        exportedAt: deps.now(),
        members: await deps.control.membersOf(handle.row.id),
        today: localNow(deps.now(), handle.info.timeZone).date,
      });
      c.header(
        "content-disposition",
        `attachment; filename="${handle.row.slug}.alimentation.json"`,
      );
      return c.json(bundle);
    } finally {
      await owner.close();
    }
  });
  w.post("/move/preview", async (c) => {
    needAdmin(c);
    return c.json(await previewMove(deps.platform, c.get("handle"), await parse(c, MoveTarget)));
  });
  w.post("/move", async (c) => {
    const a = needAdmin(c);
    const b = await parse(c, MoveBody);
    const handle = c.get("handle");
    if (b.confirm !== handle.row.slug)
      throw invalid("Type the workspace address to confirm the move.");
    const out =
      b.target.kind === "database"
        ? await moveToDatabase(deps.platform, handle, asRow(a), b.target.url)
        : await moveToInstance(deps.platform, handle, asRow(a), b.target, b.confirmName);
    actorCache.clear();
    accountSeen.clear();
    return c.json(out);
  });
  w.post("/wipe", async (c) => {
    needAdmin(c);
    const b = await parse(c, ConfirmBody);
    const handle = c.get("handle");
    if (b.confirm !== handle.row.slug)
      throw invalid("Type the workspace address to confirm that everything should be deleted.");
    const out = await wipeWorkspace(deps.platform, handle.row.id);
    actorCache.clear();
    accountSeen.clear();
    return c.json(out, out.done ? 200 : 202);
  });

  // --- handing older months over: only an admin, in a session; no key, no operator --------------------

  const needActingAdmin = (c: Context<{ Variables: Vars }>) => {
    if (c.get("agent") || who(c).role !== "admin") throw forbidden("Only an admin can do that.");
    return needAccount(c);
  };
  w.get("/retention", async (c) => {
    needActingAdmin(c);
    return c.json(await retentionStatus(deps.platform, c.get("handle")));
  });
  w.post("/retention/window", async (c) => {
    needActingAdmin(c);
    const b = await parse(c, RetentionWindow);
    return c.json(await setWindow(deps.platform, c.get("handle"), b.months));
  });
  w.post("/retention/prepare", async (c) => {
    const a = needActingAdmin(c);
    const b = await parse(c, PrepareRetention);
    const handle = c.get("handle");
    const out = await prepareArchive(
      deps.platform,
      handle,
      { accountId: a.id, actor: who(c) },
      b.through,
    );
    c.header(
      "content-disposition",
      `attachment; filename="${handle.row.slug}.${b.through}.alimentation.json"`,
    );
    c.header("x-offer-id", out.offer.id);
    c.header("x-offer-expires", out.offer.expiresAt);
    c.header("x-checksum", out.bundle.manifest.digest);
    return c.json(out.bundle);
  });
  w.post("/retention/confirm", async (c) => {
    const a = needActingAdmin(c);
    const type = c.req.header("content-type") ?? "";
    const bytes = await readBytes(c, MAX_ARCHIVE_UPLOAD_BYTES);
    let file: Uint8Array = bytes;
    if (type.toLowerCase().startsWith("multipart/form-data")) {
      const form = await new Response(bytes as BodyInit, { headers: { "content-type": type } })
        .formData()
        .catch(() => null);
      const part = form?.get("file");
      if (!(part instanceof Blob)) throw invalid("Send the saved file as the form field `file`.");
      file = new Uint8Array(await part.arrayBuffer());
    }
    return c.json(await confirmArchive(deps.platform, c.get("handle"), { accountId: a.id }, file));
  });
  w.post("/retention/apply", async (c) => {
    const a = needActingAdmin(c);
    const b = await parse(c, ApplyRetention);
    const out = await applyArchive(
      deps.platform,
      c.get("handle"),
      { accountId: a.id, personId: who(c).personId },
      b,
    );
    actorCache.clear();
    return c.json(out);
  });
  w.post("/retention/cancel", async (c) => {
    needActingAdmin(c);
    const b = await parse(c, CancelRetention);
    return c.json(await cancelArchive(deps.platform, c.get("handle"), b.offerId));
  });

  // --- the MCP server: the routes an agent's key opens, as tools ---------------------------------

  const MCP_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
  const rpc = (id: unknown, result: unknown) => ({ jsonrpc: "2.0" as const, id, result });
  const rpcError = (id: unknown, code: number, message: string) => ({
    jsonrpc: "2.0" as const,
    id: id ?? null,
    error: { code, message },
  });

  app.on(["GET", "DELETE"], "/mcp", (c) =>
    c.json({ error: { code: "method_not_allowed", message: "No stream, and no session." } }, 405, {
      allow: "POST",
    }),
  );

  app.post("/mcp", async (c) => {
    // Without a good token the answer says where to learn how to get one (RFC 9728), and that the one sent was no good.
    let key: Agent | null;
    try {
      key = await keyOf(c);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401)
        c.header("www-authenticate", challengeHeader(config.appOrigin, true));
      throw e;
    }
    if (!key) {
      c.header("www-authenticate", challengeHeader(config.appOrigin, false));
      throw new ApiError(
        401,
        "bad_key",
        "Send a key (alk_…) or an access token as Authorization: Bearer …",
      );
    }
    const handle = await deps.directory.byId(key.workspaceId);
    if (!handle || key.workspaceId !== handle.row.id)
      throw new ApiError(
        401,
        "bad_key",
        "That key was not accepted. It may be wrong, or it may have ended.",
      );
    const text = c.req.raw.body ? new TextDecoder().decode(await readBytes(c, MAX_MCP_BYTES)) : "";
    let msg:
      | { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> }
      | undefined;
    try {
      msg = JSON.parse(text);
    } catch {
      // Answered below, once it has been held to the same pace as the rest.
    }
    // A tool call makes a request to the kitchen and is held to its limits there. What is answered here (listing,
    // a ping) uses none of the kitchen's day, and is only kept from flooding.
    if (msg?.method !== "tools/call" && deps.gate.throttle(`mcp:${key.id}`) !== null) {
      c.header("retry-after", "1");
      throw new ApiError(429, "rate_limited", "Slow down a little.");
    }
    if (msg === undefined) return c.json(rpcError(null, -32700, "That is not JSON."));
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string")
      return c.json(
        rpcError((msg as { id?: unknown })?.id, -32600, "That is not a JSON-RPC 2.0 request."),
      );
    // A message with no id is a notification: it is taken and not answered.
    if (msg.id === undefined) return c.body(null, 202);

    const money = handle.info.moneyEnabled;
    const tools =
      key.kind === "key"
        ? toolsFor(key.scopes, schemaOf, money)
        : toolsForGrant(key.permissions, schemaOf, money);
    const toolNames = tools.map((t) => t.name);
    /** An ordinary request to the kitchen with this key: it is checked, counted and recorded as any other. */
    const asKey = (method: string, pathAndQuery: string, body?: unknown) =>
      app.request(`http://localhost${pathAndQuery}`, {
        method,
        headers: {
          authorization: must(c.req.header("authorization")),
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    const base = `/api/w/${encodeURIComponent(handle.row.slug)}`;
    type Boot = {
      holidays?: { date: string; confirmed: boolean }[];
      me?: { personId?: string };
      today?: string;
      policy?: { workingDays?: number[]; holidays?: { count?: string } };
      services?: KitchenWords["services"] & { id: string }[];
      catalogue?: KitchenWords["catalogue"];
      enrolments?: { serviceId: string; activeFrom: string; activeTo: string | null }[];
      specials?: {
        id: string;
        date: string;
        serviceId: string;
        mealId: string | null;
        parts: Special["parts"];
        mode: string;
      }[];
    };
    /** The kitchen's answer as JSON, or the error to give back in its words. */
    const read = async (pathAndQuery: string) => {
      const res = await asKey("GET", pathAndQuery);
      const text = await res.text();
      if (!res.ok) {
        let message = text;
        try {
          message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text;
        } catch {}
        throw new ApiError(res.status, "refused", message);
      }
      return { text, json: JSON.parse(text) as Boot };
    };
    /**
     * What the kitchen serves, as the kitchen says it, for the words of a prompt or the guide. A key that cannot
     * read it, or a kitchen that does not answer, gets the plain words instead.
     */
    const kitchenWords = async (): Promise<KitchenWords | undefined> => {
      if (!toolNames.includes("get_bootstrap")) return undefined;
      try {
        const boot = (await read(`${base}/bootstrap`)).json;
        if (!boot.services || !boot.catalogue || !boot.today) return undefined;
        return { services: boot.services, catalogue: boot.catalogue, today: boot.today };
      } catch {
        return undefined;
      }
    };
    const refused = (e: unknown) =>
      e instanceof ApiError
        ? rpcError(msg.id, -32603, `The kitchen answered ${e.status}: ${e.message}`)
        : null;
    switch (msg.method) {
      case "initialize": {
        const asked = String(msg.params?.protocolVersion ?? "");
        return c.json(
          rpc(msg.id, {
            protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0],
            capabilities: { tools: {}, prompts: {}, resources: {}, completions: {} },
            serverInfo: { name: "alimentation", version: "1" },
            instructions: `${
              key.kind === "key"
                ? `This key is for the kitchen “${handle.row.displayName}”, as its ${key.role}, with the scopes ${key.scopes.join(", ")}. What you do is recorded in the kitchen as done by an agent, for the person who gave you the key.`
                : `This connection is for the kitchen “${handle.row.displayName}”, as its ${key.role}. You act as the person who connected you, in that role, for the permissions they chose; what they left out is refused. What you do is recorded in the kitchen as done by an agent, ${key.label}, for that person.`
            } ${money ? "Amounts are in minor units of the kitchen’s currency (paise, cents), which get_bootstrap names in `workspace.locale.currency`. " : "This kitchen does not track money: it counts meals and has no prices, bills or payments. "}Start with get_bootstrap. The server also has prompts (starting points for common jobs${money ? ": logging meals, reading a balance, saying a payment was made" : ": logging meals"}) and resources (the kitchen guide at alimentation://kitchen/guide, the menu, the holidays and your ${money ? "ledger" : "meal counts"}): read the guide first.`,
          }),
        );
      }
      case "ping":
        return c.json(rpc(msg.id, {}));
      case "tools/list":
        return c.json(
          rpc(msg.id, {
            tools: tools.map((t) => ({
              name: t.name,
              title: toolTitle(t.name),
              description: t.description,
              inputSchema: t.inputSchema,
              annotations: {
                readOnlyHint: t.readOnly,
                destructiveHint: t.op.method === "delete",
              },
            })),
          }),
        );
      case "tools/call": {
        const name = String(msg.params?.name ?? "");
        const tool = tools.find((t) => t.name === name);
        if (!tool)
          return c.json(rpcError(msg.id, -32602, `There is no tool “${name}” for this key.`));
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        const missing = (tool.inputSchema.required as string[]).filter(
          (n) => args[n] === undefined,
        );
        if (missing.length)
          return c.json(rpcError(msg.id, -32602, `Missing: ${missing.join(", ")}.`));
        // An entry said in names becomes the ids the kitchen takes, or an answer that lists the choices.
        let said: Record<string, unknown> | undefined;
        if (LOG_TOOLS.has(tool.name)) {
          try {
            const b = (await read(`${base}/bootstrap`)).json;
            const made = logBody(args as unknown as LogWords, {
              today: b.today ?? "",
              me: { personId: b.me?.personId ?? "" },
              services: b.services ?? [],
              catalogue: b.catalogue ?? [],
              specials: b.specials ?? [],
            } satisfies McpBoot);
            if (!made.ok)
              return c.json(
                rpc(msg.id, { content: [{ type: "text", text: made.message }], isError: true }),
              );
            said = made.body;
          } catch (e) {
            const out = refused(e);
            if (out) return c.json(out);
            throw e;
          }
        }
        let path = tool.op.path.replace(":slug", encodeURIComponent(handle.row.slug));
        for (const n of tool.parts.path)
          path = path.replace(`:${n}`, encodeURIComponent(String(args[n])));
        const query = new URLSearchParams();
        for (const n of tool.parts.query) if (args[n] !== undefined) query.set(n, String(args[n]));
        const body =
          said ??
          (tool.parts.body === "whole"
            ? args.body
            : tool.parts.body
              ? Object.fromEntries(
                  tool.parts.body.filter((n) => args[n] !== undefined).map((n) => [n, args[n]]),
                )
              : undefined);
        // An ordinary request to the kitchen, as this key: the same checks, the same count, the same record.
        const res = await asKey(
          tool.op.method.toUpperCase(),
          `${path}${query.size ? `?${query}` : ""}`,
          body,
        );
        const text = await res.text();
        return c.json(
          rpc(msg.id, {
            content: [{ type: "text", text: text || "(no content)" }],
            isError: !res.ok,
          }),
        );
      }
      case "prompts/list":
        return c.json(rpc(msg.id, { prompts: promptsFor(toolNames, money, await kitchenWords()) }));
      case "prompts/get": {
        const name = String(msg.params?.name ?? "");
        const got = getPrompt(
          name,
          msg.params?.arguments as Record<string, unknown> | undefined,
          toolNames,
          money,
          promptNeeds(name) ? await kitchenWords() : undefined,
        );
        if (!got.ok) return c.json(rpcError(msg.id, -32602, got.message));
        return c.json(rpc(msg.id, { description: got.description, messages: got.messages }));
      }
      case "resources/list":
        return c.json(rpc(msg.id, { resources: resourcesFor(toolNames) }));
      case "resources/templates/list":
        return c.json(rpc(msg.id, { resourceTemplates: resourceTemplatesFor(toolNames) }));
      case "resources/read": {
        const uri = String(msg.params?.uri ?? "");
        const ref = parseResource(uri);
        if (!ref || !canRead(ref, toolNames))
          return c.json(rpcError(msg.id, -32002, `There is no resource “${uri}” for this key.`));
        try {
          let mimeType = "application/json";
          let text: string;
          if (ref.kind === "guide") {
            mimeType = "text/plain";
            text = kitchenGuide(money, await kitchenWords());
          } else if (ref.kind === "menu") {
            // The services come with the menus, so the ids in a menu can be read.
            const [services, menus] = await Promise.all([
              read(`${base}/services`),
              read(`${base}/menus`),
            ]);
            text = JSON.stringify({ services: services.json, menus: menus.json }, null, 2);
          } else if (ref.kind === "catalogue") {
            const [services, items] = await Promise.all([
              read(`${base}/services`),
              read(`${base}/catalogue`),
            ]);
            text = JSON.stringify({ services: services.json, items: items.json }, null, 2);
          } else if (ref.kind === "prices") text = (await read(`${base}/rate-cards`)).text;
          else if (ref.kind === "holidays")
            text = JSON.stringify((await read(`${base}/bootstrap`)).json.holidays ?? [], null, 2);
          else {
            // The ledger is of one person: the one the key acts as, which the kitchen says.
            const me = (await read(`${base}/bootstrap`)).json.me?.personId as string | undefined;
            if (!me) return c.json(rpcError(msg.id, -32002, "This key has no person to read for."));
            text = (
              await read(`${base}/ledger?${new URLSearchParams({ month: ref.month, person: me })}`)
            ).text;
          }
          return c.json(rpc(msg.id, { contents: [{ uri, mimeType, text }] }));
        } catch (e) {
          const out = refused(e);
          if (out) return c.json(out);
          throw e;
        }
      }
      case "completion/complete": {
        const ref = msg.params?.ref as { type?: string; name?: string; uri?: string } | undefined;
        const arg = msg.params?.argument as { name?: string; value?: string } | undefined;
        const argName = String(arg?.name ?? "");
        const empty = { completion: { values: [], total: 0, hasMore: false } };
        let known: boolean;
        let takes: readonly string[] = [];
        if (ref?.type === "ref/prompt") {
          const needs = promptNeeds(String(ref.name ?? ""));
          known =
            !!needs &&
            needs.every((n) => toolNames.includes(n)) &&
            (money || !promptIsMoney(String(ref.name ?? "")));
          takes = promptArguments(String(ref.name ?? "")) ?? [];
        } else if (ref?.type === "ref/resource") {
          known = ref.uri === LEDGER_TEMPLATE && canRead({ kind: "ledger", month: "" }, toolNames);
          takes = ["month"];
        } else known = false;
        if (!known) return c.json(rpc(msg.id, empty));
        if (!takes.includes(argName) || !(COMPLETABLE as readonly string[]).includes(argName))
          return c.json(rpc(msg.id, empty));
        // The names of services and items are the kitchen's to share: a key that cannot read them is offered none.
        if (argName === "service" && !toolNames.includes("get_services"))
          return c.json(rpc(msg.id, empty));
        if (argName === "item" && !toolNames.includes("get_catalogue"))
          return c.json(rpc(msg.id, empty));
        const ctx: CompletionContext = {
          today: localNow(deps.now(), handle.info.timeZone).date,
          role: key.role as Role,
          workingDays: [1, 2, 3, 4, 5],
          holidays: [],
        };
        if (argName === "date") {
          // Which days are working days, and which are holidays, are the kitchen's to say.
          try {
            const boot = (await read(`${base}/bootstrap`)).json;
            ctx.today = boot.today ?? ctx.today;
            ctx.workingDays = boot.policy?.workingDays ?? ctx.workingDays;
            const all = boot.policy?.holidays?.count === "all";
            ctx.holidays = ((boot.holidays ?? []) as { date: string; confirmed: boolean }[])
              .filter((h) => all || h.confirmed)
              .map((h) => h.date);
          } catch (e) {
            const out = refused(e);
            if (out) return c.json(out);
            throw e;
          }
        }
        if (argName === "service" || argName === "item") {
          // What is on offer today, and for a member only the services they take: the kitchen answers for their key.
          try {
            const boot = (await read(`${base}/bootstrap`)).json;
            const today = boot.today ?? ctx.today;
            const live = (x: { archivedOn: string | null }) =>
              x.archivedOn === null || x.archivedOn > today;
            const takes = (id: string) =>
              (boot.enrolments ?? []).some(
                (e) =>
                  e.serviceId === id &&
                  e.activeFrom <= today &&
                  (e.activeTo === null || e.activeTo >= today),
              );
            ctx.services = (boot.services ?? [])
              .filter((x) => live(x) && (key.role !== "consumer" || takes(x.id)))
              .map((x) => x.name);
            ctx.items = (boot.catalogue ?? [])
              .filter(live)
              .map((x) => ({ name: x.name, kind: x.kind }));
            const prior = (
              msg.params?.context as { arguments?: Record<string, unknown> } | undefined
            )?.arguments?.action;
            if (typeof prior === "string") ctx.action = prior;
          } catch (e) {
            const out = refused(e);
            if (out) return c.json(out);
            throw e;
          }
        }
        return c.json(
          rpc(msg.id, { completion: complete(argName, String(arg?.value ?? ""), ctx) }),
        );
      }
      default:
        return c.json(rpcError(msg.id, -32601, `There is no method “${msg.method}”.`));
    }
  });

  app.route("/api/w/:slug", w);
  app.notFound((c) =>
    c.json({ error: { code: "not_found", message: "Not found.", id: c.get("reqId") } }, 404),
  );
  return app;
}
