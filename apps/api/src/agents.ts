import { LOG_ACTIONS, must } from "@alimentation/core";
import { AGENT_SCOPES, type AgentScope } from "./agent-scopes.ts";
import { type Bytes, randomBytes, toBase64Url } from "./crypto/aead.ts";
import {
  agentScopeOf,
  type Need,
  needChoices,
  needOf,
  OPERATIONS,
  type Operation,
} from "./openapi.ts";

/**
 * The parts of agent access that are not the request itself: what a key looks like, which routes a scope
 * opens, and the tools the MCP server offers, which are those routes and no others.
 */

export const TOKEN_PREFIX = "alk_";
/** What an app connected through OAuth holds: an access token, and the refresh token that gets the next one. */
export const ACCESS_PREFIX = "alo_";
export const REFRESH_PREFIX = "alr_";
export const DEFAULT_KEY_DAYS = 90;
export const MAX_ACTIVE_KEYS = 5;

/** 32 random bytes, so there is nothing to guess and nothing to find by trying. */
export const newAgentToken = (): string => TOKEN_PREFIX + toBase64Url(randomBytes(32));
export const looksLikeAgentToken = (t: string): boolean => /^alk_[A-Za-z0-9_-]{43}$/.test(t);

/** Only this is kept of a key. */
export const hashAgentToken = async (token: string): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));

const KITCHEN = OPERATIONS.filter((o) => o.kitchen);
const matchers = KITCHEN.map((op) => ({
  op,
  method: op.method.toUpperCase(),
  re: new RegExp(`^${op.path.replace(/:[A-Za-z]+/g, "[^/]+")}$`),
  scope: agentScopeOf(op),
  need: needOf(op),
}));

/**
 * The route a request is for, the scope a key needs for it (null when it is a person's alone), and what an app
 * connected through OAuth needs (null when it stays with a person whatever was given).
 */
export function routeFor(
  method: string,
  path: string,
): { op: Operation; scope: AgentScope | null; need: Need | null } | undefined {
  return matchers.find((m) => m.method === method.toUpperCase() && m.re.test(path));
}

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  op: Operation;
  /** True for a tool that only reads. */
  readOnly: boolean;
  /** The names of the arguments that go in the path, in the query, and in the body. */
  parts: { path: string[]; query: string[]; body: string[] | "whole" | null };
}

type JsonSchema = {
  type?: string;
  properties?: Record<string, Record<string, unknown>>;
  required?: string[];
};

/** `get_bootstrap`, `post_log`, `delete_log_id`: the method and the part of the path after the kitchen's address. */
export const toolName = (op: Operation): string =>
  `${op.method}_${op.path.replace("/api/w/:slug/", "").replace(/[^A-Za-z0-9]+/g, "_")}`;

/** The two tools that write or check an entry say a service and an item by name, and are turned into ids by the server. */
export const LOG_TOOLS: ReadonlySet<string> = new Set(["post_log", "post_log_check"]);

const LOG_TOOL_PROPERTIES: Record<string, Record<string, unknown>> = {
  date: { type: "string", description: "The day, as YYYY-MM-DD." },
  action: {
    type: "string",
    enum: [...LOG_ACTIONS],
    description:
      "Leave (skip), Plate (swap a dish or change its portion), Extra (more of an add-on, with qty), Join (an opt-in special) or Supplier Off (the kitchen is closed for everyone; only the supplier or an admin).",
  },
  service: {
    type: "string",
    description:
      "The service, by name (any case) or id; see get_services. Needed for Plate, Extra and Join when the kitchen has more than one; left out, a Leave or Supplier Off is for the whole day.",
  },
  item: {
    type: "string",
    description:
      "For Extra the add-on, by name (any case) or id; see get_catalogue. Not for Leave, Join or Supplier Off.",
  },
  kind: {
    type: "string",
    enum: ["dish", "addon"],
    description: "Which kind of item `item` names, when a name could be more than one.",
  },
  dish: {
    type: "string",
    description:
      "Plate: the dish on the plate to change, by name or id; get_plate lists them for a day.",
  },
  swap_to: {
    type: "string",
    description: "Plate: the dish served instead, by name or id. It must be one the plate offers.",
  },
  portion: {
    type: "integer",
    description:
      "Plate: how many of the dish, from 0 (none) to its largest, where the plate lets one choose.",
  },
  special: {
    type: "string",
    description:
      "Join: the name of the special's meal, among the opt-in specials of that day and service.",
  },
  qty: {
    type: ["integer", "string"],
    description:
      'How many, for Extra: from 1 to the item\'s largest quantity. Something counted in parts also takes a part, such as "1/2" or "3/8".',
  },
  personId: {
    type: "string",
    description: "Who it is for; the person the key acts as if left out. Not for Supplier Off.",
  },
  note: { type: "string", description: "A note on the entry, up to 500 characters." },
};

/**
 * The tools for a key that has these scopes: one for each route they open, and none for what is a person's.
 * In a kitchen that does not track money there is no tool for a route about money, whatever the scopes.
 */
export function toolsFor(
  scopes: readonly AgentScope[],
  schemaOf: (s: NonNullable<Operation["body"]>) => JsonSchema,
  moneyEnabled = true,
): McpTool[] {
  return buildTools((m) => !!m.scope && scopes.includes(m.scope), schemaOf, moneyEnabled);
}

/**
 * The tools for an app connected through OAuth that was given these permissions: one for each route whose need
 * they meet (for a route that takes one of several, any of them), and none for what stays with a person.
 */
export function toolsForGrant(
  permissions: readonly string[],
  schemaOf: (s: NonNullable<Operation["body"]>) => JsonSchema,
  moneyEnabled = true,
): McpTool[] {
  return buildTools(
    (m) => !!m.need && needChoices(m.need).some((n) => permissions.includes(n)),
    schemaOf,
    moneyEnabled,
  );
}

function buildTools(
  open: (m: (typeof matchers)[number]) => boolean,
  schemaOf: (s: NonNullable<Operation["body"]>) => JsonSchema,
  moneyEnabled: boolean,
): McpTool[] {
  const out: McpTool[] = [];
  for (const m of matchers) {
    if (!open(m)) continue;
    if (m.op.money && !moneyEnabled) continue;
    const properties: Record<string, Record<string, unknown>> = {};
    const required: string[] = [];
    const pathNames = [...m.op.path.matchAll(/:([A-Za-z]+)/g)]
      .map((x) => must(x[1]))
      .filter((n) => n !== "slug");
    for (const n of pathNames) {
      properties[n] = { type: "string", description: m.op.params?.[n] ?? "The id (a UUID)." };
      required.push(n);
    }
    const queryNames: string[] = [];
    if (m.op.query) {
      const q = schemaOf(m.op.query);
      for (const [n, sch] of Object.entries(q.properties ?? {})) {
        properties[n] = sch;
        queryNames.push(n);
      }
      required.push(...(q.required ?? []));
    }
    let body: McpTool["parts"]["body"] = null;
    if (m.op.body) {
      const b = schemaOf(m.op.body);
      if (b.type === "object" && b.properties) {
        body = Object.keys(b.properties);
        for (const [n, sch] of Object.entries(b.properties)) properties[n] ??= sch;
        required.push(...(b.required ?? []));
      } else {
        body = "whole";
        properties.body = b as Record<string, unknown>;
        required.push("body");
      }
    }
    const name = toolName(m.op);
    if (LOG_TOOLS.has(name)) {
      // Said in names, not ids: the server looks them up in the kitchen's own catalogue and services.
      for (const k of Object.keys(properties)) delete properties[k];
      Object.assign(properties, LOG_TOOL_PROPERTIES);
      required.length = 0;
      required.push("date", "action");
      body = Object.keys(LOG_TOOL_PROPERTIES);
    }
    out.push({
      name,
      description: LOG_TOOLS.has(name)
        ? `${m.op.summary}. Say the service and the item by name (any case) or by id: a name that is not the kitchen’s, or could mean more than one, is answered with the names to choose from. Leave and Supplier Off with no service are for the whole day; Plate, Extra and Join need a service when the kitchen has more than one. Say a plate change as “dish”, “swap_to” and “portion”, and a join as “special”. In a kitchen where the cook records changes to a plate (policy.plateChanges.who is “staff”), do not retry a refused plate change: tell the person to tell the cook. See get_services, get_catalogue and get_plate.`
        : `${m.op.summary}. ${m.op.description ?? ""}`.trim().slice(0, 1200),
      inputSchema: {
        type: "object",
        properties,
        required: [...new Set(required)],
        additionalProperties: false,
      },
      op: m.op,
      readOnly: m.op.method === "get" || m.scope === "read" || m.need === "read",
      parts: { path: pathNames, query: queryNames, body },
    });
  }
  return out;
}

export { AGENT_SCOPES };
