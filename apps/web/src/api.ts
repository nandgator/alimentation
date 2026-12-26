/** One place that talks to the server. Errors carry what the server said, in words meant to be shown. */

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues: { path?: string; message: string }[] = [],
    /** What else the server said with it (the cut that took an archived month, the blockers of a refusal). */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface Reply<T> {
  data: T;
  /** True when the browser could not reach the server and this is the copy saved on the device. */
  fromDevice: boolean;
}

/** Which of their roles the person is acting as, when they hold more than one here. */
let actingAs: string | null = null;
export const setActingAs = (role: string | null) => {
  actingAs = role;
};
/** The role reads are sent as now: an answer is kept under it, since another role may be told something else. */
export const actingAsNow = () => actingAs;

/**
 * Where a save's answer about the kitchen goes. A save made to this kitchen asks (`x-want-patch`) for the kitchen
 * as it now stands, and the answer is handed to `apply` and taken out of what the caller sees, so a screen
 * need not fetch `/bootstrap` again after every change. `patch` is null when the server could not work it out
 * (then `apply` should ask again); `at` orders answers that cross, so that an older one never replaces a newer.
 */
let patcher: {
  prefix: string;
  apply: (patch: unknown, at: number) => void;
  role: () => string | undefined;
} | null = null;
export function onKitchenPatch(
  prefix: string,
  apply: (patch: unknown, at: number) => void,
  /** The role the page is showing. */
  role: () => string | undefined,
) {
  const mine = { prefix, apply, role };
  patcher = mine;
  return () => {
    if (patcher === mine) patcher = null;
  };
}

/**
 * A kitchen that is asked too quickly says "slow down" and how long to wait. A refused request was
 * not counted and changed nothing, so a read waits that long (a few seconds at most) and asks again,
 * and the person sees a pause rather than an error. Only reads: anything that writes is the person's to repeat.
 */
const SLOW_DOWN_TRIES = 3;
const SLOW_DOWN_MOST_MS = 5000;

/** Told when the server says the person is signed out, so a page left open past the session's end shows the sign-in. */
let signedOutListener: (() => void) | null = null;
export const onSignedOut = (fn: () => void) => {
  signedOutListener = fn;
  return () => {
    if (signedOutListener === fn) signedOutListener = null;
  };
};

function failureOf(status: number, json: unknown): ApiFailure {
  const e = (
    json as {
      error?: { code?: string; message?: string; issues?: never[]; [k: string]: unknown };
    } | null
  )?.error;
  const { code, message, issues, id: _id, ...extra } = e ?? {};
  return new ApiFailure(
    status,
    code ?? "error",
    message ?? "Something went wrong. Try again.",
    issues ?? [],
    extra,
  );
}

async function call<T>(
  method: string,
  path: string,
  body?: unknown,
  /** Sent as it is, with this content type, instead of the body as JSON. */
  raw?: { type: string; value: string },
  /** Acts as this role for this one request, in place of the role the person is viewing as. */
  as?: string,
): Promise<Reply<T>> {
  let res: Response;
  const wantsPatch = method !== "GET" && patcher !== null && path.startsWith(patcher.prefix);
  for (let tried = 0; ; tried++) {
    try {
      res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: {
          ...(wantsPatch ? { "x-want-patch": "1" } : {}),
          // A save made in another role's name (the admin who is also the cook) still tells the page's own role.
          ...(wantsPatch && as && patcher?.role() && as !== patcher.role()
            ? { "x-patch-as": patcher.role() }
            : {}),
          ...(raw
            ? { "content-type": raw.type }
            : body === undefined
              ? {}
              : { "content-type": "application/json" }),
          ...(as || actingAs ? { "x-acting-as": as ?? actingAs ?? "" } : {}),
        },
        body: raw ? raw.value : body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiFailure(0, "offline", "You appear to be offline.");
    }
    if (res.status !== 429 || method !== "GET" || tried >= SLOW_DOWN_TRIES) break;
    // Only the short, per-second kind of 429 is worth waiting out; the day's budget is not.
    const wait = Number(res.headers.get("retry-after")) * 1000;
    if (!(wait > 0 && wait <= SLOW_DOWN_MOST_MS)) break;
    await new Promise((r) => setTimeout(r, wait));
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const failure = failureOf(res.status, json);
    if (failure.code === "signed_out") signedOutListener?.();
    throw failure;
  }
  if (wantsPatch && json && typeof json === "object" && "patch" in json) {
    const { patch, patchAt, ...rest } = json as { patch: unknown; patchAt?: number };
    patcher?.apply(patch, patchAt ?? 0);
    json = Object.keys(rest).length > 0 ? rest : null;
  }
  return { data: json as T, fromDevice: res.headers.get("x-from-device") === "1" };
}

export const api = {
  get: <T>(path: string) => call<T>("GET", path),
  post: <T>(path: string, body?: unknown, as?: string) =>
    call<T>("POST", path, body ?? {}, undefined, as),
  patch: <T>(path: string, body: unknown) => call<T>("PATCH", path, body),
  put: <T>(path: string, body: unknown) => call<T>("PUT", path, body),
  del: <T>(path: string) => call<T>("DELETE", path),
};

/**
 * A file the server makes for a download, asked for with a POST: the bytes as they came, the name it suggests and
 * the headers it set, so that the caller can keep exactly what it was sent.
 */
export async function postForFile(
  path: string,
  body: unknown,
): Promise<{ blob: Blob; filename: string; headers: Headers }> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        ...(actingAs ? { "x-acting-as": actingAs } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiFailure(0, "offline", "You appear to be offline.");
  }
  if (!res.ok) throw failureOf(res.status, await res.json().catch(() => null));
  const named = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "");
  return { blob: await res.blob(), filename: named?.[1] ?? "download.json", headers: res.headers };
}

/** A saved file sent back as a form, for the routes that take one. */
export async function postFile<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.set("file", file);
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: actingAs ? { "x-acting-as": actingAs } : {},
      body: form,
    });
  } catch {
    throw new ApiFailure(0, "offline", "You appear to be offline.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw failureOf(res.status, json);
  return json as T;
}

/** A csv file sent as it is, for the routes that take one. */
export const postCsv = async <T>(path: string, csv: string): Promise<T> =>
  (await call<T>("POST", path, undefined, { type: "text/csv", value: csv })).data;

/** The same, when only the data is wanted. */
export const getJson = async <T>(path: string) => (await api.get<T>(path)).data;
export const postJson = async <T>(path: string, body?: unknown, as?: string) =>
  (await api.post<T>(path, body, as)).data;

export interface Me {
  account: { id: string; email: string; name: string | null } | null;
  operator?: boolean;
  /** The organisations this account is the head office of. */
  organisations?: { id: string; name: string; kitchens: number }[];
  workspaces?: {
    slug: string;
    name: string;
    state: "ACTIVE" | "MIGRATING" | "MOVED" | "WIPING";
    movedTo: string | null;
    roles: ("admin" | "supplier" | "consumer")[];
  }[];
  /** Who may start a kitchen here, and whether this account may now. Only when signed in. */
  signup?: {
    mode: "open" | "invite" | "closed";
    /** Why this account cannot start a kitchen now; `null` when it can. */
    refusal: "closed" | "invite_only" | "limit" | null;
    /** It has asked for a place and is waiting. */
    requested: boolean;
    maxWorkspaces: number | null;
  };
  authDev: boolean;
  /** Development sign-in asks for the code printed where the app was started. */
  authDevCode?: boolean;
  signInWithProvider: boolean;
  /** False where the instance allows no kitchen that tracks money (`MONEY_ALLOWED=0`). */
  moneyAllowed?: boolean;
}

export interface Capacity {
  capacity: number;
  used: number;
  open: boolean;
  binding: string;
  dedicated: boolean;
  /** Who may start a kitchen. A dedicated instance lets only its operators, whatever this says. */
  signup: "open" | "invite" | "closed";
}
