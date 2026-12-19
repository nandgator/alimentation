import { grantableActions, type Role } from "@alimentation/core";
import { ACCESS_PREFIX, REFRESH_PREFIX } from "./agents.ts";
import { type Bytes, randomBytes, sameSecret, toBase64Url } from "./crypto/aead.ts";

/**
 * The parts of OAuth that are not a request: what the tokens look like, how a redirect address is judged, how
 * PKCE is checked, and what the two metadata documents say. The server is its own authorization server for its own
 * MCP endpoint (the MCP authorization specification, 2025-06-18, which 2025-11-25 keeps), so each of these is
 * small and checked by itself.
 */

export const CODE_PREFIX = "alc_";
export const CODE_TTL_SECONDS = 60;
export const ACCESS_TTL_SECONDS = 3600;
/** A refresh token lasts this long from its issue, and each use gives a new one, so an app in use keeps its grant. */
export const REFRESH_TTL_SECONDS = 30 * 86_400;
/** A registration that no person has used is forgotten after this long. */
export const REGISTRATION_TTL_SECONDS = 86_400;
export const MAX_UNUSED_REGISTRATIONS = 2000;
export const MAX_ACTIVE_GRANTS = 20;
export const SCOPE = "kitchen";

const token = (prefix: string): string => prefix + toBase64Url(randomBytes(32));
export const newAccessToken = (): string => token(ACCESS_PREFIX);
export const newRefreshToken = (): string => token(REFRESH_PREFIX);
export const newCode = (): string => token(CODE_PREFIX);
export const looksLikeAccessToken = (t: string): boolean => /^alo_[A-Za-z0-9_-]{43}$/.test(t);
export const looksLikeRefreshToken = (t: string): boolean => /^alr_[A-Za-z0-9_-]{43}$/.test(t);
export const looksLikeCode = (t: string): boolean => /^alc_[A-Za-z0-9_-]{43}$/.test(t);

/** Only this is kept of a code or a token. */
export const hashSecret = async (secret: string): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));

// --- PKCE (RFC 7636): S256 only ---------------------------------------------------------------------------

/** A challenge is the 43 characters of a SHA-256 hash in base64url. */
export const isChallenge = (c: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(c);
export const isVerifier = (v: string): boolean => /^[A-Za-z0-9\-._~]{43,128}$/.test(v);

export async function challengeOf(verifier: string): Promise<string> {
  return toBase64Url(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))),
  );
}

export async function verifierMatches(verifier: string, challenge: string): Promise<boolean> {
  if (!isVerifier(verifier)) return false;
  return sameSecret(await challengeOf(verifier), challenge);
}

// --- redirect addresses (RFC 6749 3.1.2, RFC 8252 7.3) ----------------------------------------------------

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** Why a redirect address cannot be registered, or null when it can: https, or http on the machine itself; no fragment, no sign-in in it. */
export function redirectProblem(uri: unknown): string | null {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > 2000)
    return "A redirect address must be a web address of at most 2000 characters.";
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return "A redirect address must be a full web address.";
  }
  if (u.hash || uri.includes("#")) return "A redirect address must not have a fragment (#).";
  if (u.username || u.password) return "A redirect address must not carry a user name or password.";
  if (u.protocol === "https:") return u.hostname ? null : "A redirect address needs a host.";
  if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return null;
  return "A redirect address must be https, or http on 127.0.0.1, [::1] or localhost.";
}

/** Whether the address asked for is one the client registered: exactly, or on the machine itself with any port. */
export function redirectAllowed(registered: readonly string[], asked: string): boolean {
  if (redirectProblem(asked) !== null) return false;
  const a = new URL(asked);
  return registered.some((r) => {
    if (r === asked) return true;
    const b = new URL(r);
    if (b.protocol !== "http:" || !LOOPBACK.has(b.hostname)) return false;
    return (
      a.protocol === "http:" &&
      a.hostname === b.hostname &&
      a.pathname === b.pathname &&
      a.search === b.search
    );
  });
}

/** What a person is shown of where the app will be sent back to. */
export const redirectHost = (uri: string): string => {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
};

/** What an app calls itself, made safe to show: no control characters, trimmed, at most 80. */
export const cleanClientName = (name: unknown): string => {
  const text =
    typeof name === "string"
      ? [...name]
          .filter((ch) => {
            const code = ch.codePointAt(0) ?? 0;
            return code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code < 0xa0);
          })
          .join("")
          .replace(/\s+/g, " ")
          .trim()
      : "";
  return (text || "An app").slice(0, 80);
};

// --- metadata ---------------------------------------------------------------------------------------------

export const mcpUrl = (origin: string): string => `${origin}/mcp`;
export const metadataUrl = (origin: string): string =>
  `${origin}/.well-known/oauth-protected-resource`;

export const protectedResourceMetadata = (origin: string) => ({
  resource: mcpUrl(origin),
  authorization_servers: [origin],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ["header"],
  resource_name: "Alimentation",
  resource_documentation: `${origin}/docs/api/agents`,
});

export const authorizationServerMetadata = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/oauth/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  registration_endpoint: `${origin}/oauth/register`,
  revocation_endpoint: `${origin}/oauth/revoke`,
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  client_id_metadata_document_supported: true,
  revocation_endpoint_auth_methods_supported: ["none"],
  scopes_supported: [SCOPE],
});

/** The header of a 401 from the MCP server: where to learn how to get a token, and that the one sent was no good when it was. */
export const challengeHeader = (origin: string, tokenGiven: boolean): string =>
  `Bearer resource_metadata="${metadataUrl(origin)}"${tokenGiven ? ', error="invalid_token"' : ""}`;

// --- the authorization request ----------------------------------------------------------------------------

export interface AuthorizationRequest {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  resource: string;
}

export type ParsedAuthorization =
  | { ok: true; request: AuthorizationRequest }
  /** `redirect` is set when the client and its redirect address were good, so the person can be sent back with the error. */
  | { ok: false; message: string; error: string; redirect?: { uri: string; state: string | null } };

/**
 * Reads the parameters of an authorization request against what is known: the client's registered addresses (undefined
 * when there is no such client) and the MCP address the app must ask for. Nothing is trusted that was not checked.
 */
export async function parseAuthorization(
  q: (name: string) => string | undefined,
  registered: readonly string[] | undefined,
  resource: string,
): Promise<ParsedAuthorization> {
  const clientId = q("client_id") ?? "";
  const redirectUri = q("redirect_uri") ?? "";
  const state = q("state") ?? null;
  if (!registered)
    return { ok: false, error: "invalid_client", message: "This app is not known here." };
  if (!redirectAllowed(registered, redirectUri))
    return {
      ok: false,
      error: "invalid_request",
      message: "The address this app asked to be sent back to is not one it registered.",
    };
  const back = { uri: redirectUri, state };
  const fail = (error: string, message: string): ParsedAuthorization => ({
    ok: false,
    error,
    message,
    redirect: back,
  });
  if ((q("response_type") ?? "") !== "code")
    return fail("unsupported_response_type", "Only response_type=code is supported.");
  const challenge = q("code_challenge") ?? "";
  if (!challenge) return fail("invalid_request", "A code_challenge is required (PKCE).");
  if ((q("code_challenge_method") ?? "") !== "S256")
    return fail("invalid_request", "code_challenge_method must be S256; plain is not accepted.");
  if (!isChallenge(challenge))
    return fail("invalid_request", "The code_challenge is not an S256 challenge.");
  const asked = q("resource");
  if (!asked) return fail("invalid_target", "The resource parameter is required (RFC 8707).");
  if (asked !== resource) return fail("invalid_target", `The resource must be ${resource}.`);
  return {
    ok: true,
    request: { clientId, redirectUri, codeChallenge: challenge, state, resource },
  };
}

/** The address to send the person back to, with a code or an error and the state they gave. */
export function backTo(
  uri: string,
  state: string | null,
  params: Record<string, string>,
  issuer: string,
): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (state !== null) u.searchParams.set("state", state);
  // RFC 9207: says which server answered, so a client with more than one cannot be confused about it.
  u.searchParams.set("iss", issuer);
  return u.toString();
}

// --- permissions ------------------------------------------------------------------------------------------

/** What may be ticked for a role: `read` is always given and not among them. */
export const grantableIds = (role: Role): string[] => grantableActions(role).map((a) => a.id);

/** The permissions a person's ticks make: `read` and the ticked ones the role can have, each once. */
export function permissionsFor(role: Role, ticked: readonly string[]): string[] | null {
  const may = new Set(grantableIds(role));
  if (!ticked.every((t) => may.has(t))) return null;
  return ["read", ...new Set(ticked)];
}

// --- clients named by the address of a document (Client ID Metadata Documents) -----------------------------

export const DOCUMENT_TIMEOUT_MS = 3000;
export const DOCUMENT_MAX_BYTES = 10_000;
export const DOCUMENT_CACHE_SECONDS = 120;

export class ClientDocumentError extends Error {}

/** A client_id that is an address to fetch rather than something this server issued. */
export const isDocumentAddress = (id: string): boolean => id.startsWith("https://");

/** Whether an IPv4 address (dotted) is one the public internet reaches: none of the private, loopback, link-local, shared, test or reserved ranges. */
function publicV4(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = p as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

/** Whether an address (IPv4, or IPv6 with or without its brackets) is one the public internet reaches. */
export function addressIsPublic(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, "").toLowerCase();
  if (!ip.includes(":")) return publicV4(ip);
  const mapped = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return publicV4(mapped[1] ?? "");
  // The same, written in hexadecimal (::ffff:7f00:1).
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (hex) {
    const hi = Number.parseInt(hex[1] ?? "0", 16);
    const lo = Number.parseInt(hex[2] ?? "0", 16);
    return publicV4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const first = Number.parseInt(ip.split(":")[0] || "0", 16);
  if (ip === "::" || ip === "::1") return false;
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7, unique local
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10, link-local
  if ((first & 0xff00) === 0xff00) return false; // multicast
  if (ip.startsWith("2001:db8:") || ip.startsWith("2001:0db8:")) return false;
  return true;
}

const PRIVATE_NAME =
  /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|test|invalid|home\.arpa)$/;

/** Why this address cannot be fetched as a client's document, or null when it can: https, a name on the public internet, no sign-in in it, a path. */
export function documentAddressProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "The client_id is not a web address.";
  }
  if (u.protocol !== "https:") return "A client_id that is an address must be https.";
  if (raw.length > 2000 || raw.includes("#"))
    return "The client_id must be short and have no fragment.";
  if (u.username || u.password) return "The client_id must not carry a user name or password.";
  if (u.port && u.port !== "443") return "The client_id must be on the usual https port.";
  if (u.pathname === "/" || u.pathname === "")
    return "The client_id needs a path (it names a document).";
  if (/\/\.\.?(\/|\?|$)/.test(raw.slice(raw.indexOf("//") + 2)))
    return "The client_id must not have dot segments.";
  const host = u.hostname;
  if (host.startsWith("[")) {
    if (!addressIsPublic(host)) return "The client_id is not on the public internet.";
  } else if (/^[0-9.]+$/.test(host) || /\.[0-9]+$/.test(host)) {
    if (!addressIsPublic(host)) return "The client_id is not on the public internet.";
  } else if (!host.includes(".") || PRIVATE_NAME.test(host)) {
    return "The client_id is not on the public internet.";
  }
  return null;
}

export interface ClientDocument {
  name: string;
  redirectUris: string[];
}

/** What a client's document says it is, if it is a good one: it names itself by the address it was fetched from, with addresses it may be sent back to. */
export function clientFromDocument(address: string, doc: unknown): ClientDocument {
  if (!doc || typeof doc !== "object" || Array.isArray(doc))
    throw new ClientDocumentError("The client’s document is not a JSON object.");
  const d = doc as Record<string, unknown>;
  if (d.client_id !== address)
    throw new ClientDocumentError("The client’s document does not name itself by its own address.");
  if ("client_secret" in d || (d.token_endpoint_auth_method ?? "none") !== "none")
    throw new ClientDocumentError("Only public clients are accepted: no client secret.");
  const uris = d.redirect_uris;
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 10)
    throw new ClientDocumentError("The client’s document needs one to ten redirect_uris.");
  for (const u of uris) {
    const why = redirectProblem(u);
    if (why) throw new ClientDocumentError(why);
  }
  return { name: cleanClientName(d.client_name), redirectUris: [...new Set(uris as string[])] };
}

/**
 * Fetches a client's document: only from a public address (the name is resolved, when this host can, and every
 * address it gives must be public), without following a redirect, in a few seconds, and no more than a few
 * kilobytes of it.
 */
export async function fetchClientDocument(
  address: string,
  how: { fetch: typeof fetch; resolve?: (host: string) => Promise<string[]> },
): Promise<ClientDocument> {
  const problem = documentAddressProblem(address);
  if (problem) throw new ClientDocumentError(problem);
  const host = new URL(address).hostname;
  if (how.resolve && !host.startsWith("[") && !/^[0-9.]+$/.test(host)) {
    let found: string[];
    try {
      found = await how.resolve(host);
    } catch {
      throw new ClientDocumentError("The client’s address could not be found.");
    }
    if (found.length === 0 || !found.every(addressIsPublic))
      throw new ClientDocumentError("The client_id is not on the public internet.");
  }
  let res: Response;
  try {
    res = await how.fetch(address, {
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(DOCUMENT_TIMEOUT_MS),
    });
  } catch {
    throw new ClientDocumentError("The client’s document could not be fetched.");
  }
  if (res.status !== 200)
    throw new ClientDocumentError(
      "The client’s document was not there (a redirect is not followed).",
    );
  if (!(res.headers.get("content-type") ?? "").toLowerCase().includes("json"))
    throw new ClientDocumentError("The client’s document is not JSON.");
  const reader = res.body?.getReader();
  if (!reader) throw new ClientDocumentError("The client’s document is empty.");
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > DOCUMENT_MAX_BYTES) {
      await reader.cancel();
      throw new ClientDocumentError("The client’s document is too large.");
    }
    parts.push(value);
  }
  let text = "";
  const decoder = new TextDecoder();
  for (const part of parts) text += decoder.decode(part, { stream: true });
  text += decoder.decode();
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ClientDocumentError("The client’s document is not JSON.");
  }
  return clientFromDocument(address, doc);
}
