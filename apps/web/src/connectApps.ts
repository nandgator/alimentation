/**
 * The AI apps a person can connect, in the order they are shown where the kitchen is, and what each needs: a link
 * that opens the app's own dialog, or the address to paste and the steps to take. Pure, so the order and the links
 * are tested without a page.
 */

export type AppId = "chatgpt" | "gemini" | "claude" | "lechat" | "vscode" | "claudecode";

export interface ConnectApp {
  id: AppId;
  name: string;
  /** Runs on the app maker's servers, which must be able to reach this one over the internet. */
  hosted: boolean;
  /** What a person does, for an app that is not opened by a link. */
  steps?: string[];
  help?: { label: string; href: string };
  /** Said under the steps. */
  caveat?: string;
}

export const APPS: Record<AppId, ConnectApp> = {
  claude: { id: "claude", name: "Claude", hosted: true },
  chatgpt: {
    id: "chatgpt",
    name: "ChatGPT",
    hosted: true,
    steps: [
      "In ChatGPT open Settings, then Apps, then Advanced settings, and turn on Developer mode.",
      "Create a custom MCP connector, give it this address, and choose OAuth.",
      "Sign in here when ChatGPT sends you, and choose what to allow.",
    ],
    help: { label: "OpenAI’s help", href: "https://help.openai.com/en/articles/12584461" },
    caveat: "Which plans have developer mode varies, and OpenAI changes it. Check its help.",
  },
  gemini: {
    id: "gemini",
    name: "Gemini",
    hosted: true,
    steps: [
      "Open gemini.google.com and go to Custom apps.",
      "Choose Add a custom app and give it this address.",
      "Sign in here when Gemini sends you, and choose what to allow.",
    ],
    help: { label: "Google’s help", href: "https://support.google.com/gemini/answer/17209137" },
  },
  lechat: {
    id: "lechat",
    name: "Mistral Le Chat",
    hosted: true,
    steps: [
      "In Le Chat open Connectors and choose Add Connector.",
      "Choose Custom MCP Connector and give it this address.",
      "Sign in here when Le Chat sends you, and choose what to allow.",
    ],
    help: {
      label: "Mistral’s help",
      href: "https://docs.mistral.ai/le-chat/knowledge-integrations/connectors/mcp-connectors",
    },
  },
  vscode: { id: "vscode", name: "VS Code", hosted: false },
  claudecode: { id: "claudecode", name: "Claude Code", hosted: false },
};

/** What is shown first, in order, and what waits under “More”, for a group of countries. */
interface Row {
  countries: ReadonlySet<string> | "*";
  shown: AppId[];
  more: AppId[];
}

const EUROPE = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB CH NO IS LI".split(
    " ",
  ),
);

/**
 * A judgement about which assistants people use where, not measured data. The first row that has the country is
 * used; the last has them all. ChatGPT and Gemini lead nearly everywhere, Claude is next, Le Chat is promoted in
 * Europe, and the tools for people who write code come after.
 */
export const ORDER: Row[] = [
  {
    countries: EUROPE,
    shown: ["chatgpt", "gemini", "lechat", "claude"],
    more: ["vscode", "claudecode"],
  },
  {
    countries: new Set(["IN"]),
    shown: ["gemini", "chatgpt", "claude"],
    more: ["lechat", "vscode", "claudecode"],
  },
  {
    countries: "*",
    shown: ["chatgpt", "gemini", "claude"],
    more: ["lechat", "vscode", "claudecode"],
  },
];

export function appsFor(country: string | null): { shown: ConnectApp[]; more: ConnectApp[] } {
  const row =
    ORDER.find((r) => r.countries === "*" || (country !== null && r.countries.has(country))) ??
    ORDER[ORDER.length - 1];
  const of = (ids: AppId[] | undefined) => (ids ?? []).map((id) => APPS[id]);
  return { shown: of(row?.shown), more: of(row?.more) };
}

/** The country a kitchen is in, from its language tag (en-IN) when that has one, else from its time zone's country. */
export function countryOfLocale(
  language: string,
  zoneCountry: (zone: string) => string | null,
  timeZone: string,
): string | null {
  try {
    const region = new Intl.Locale(language).region;
    if (region) return region;
  } catch {
    // a tag the browser does not know
  }
  return zoneCountry(timeZone);
}

export const mcpAddress = (origin: string): string => `${origin}/mcp`;
export const APP_NAME = "Alimentation";

export const claudeLink = (origin: string): string =>
  `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent(APP_NAME)}&connectorUrl=${encodeURIComponent(mcpAddress(origin))}`;

/** VS Code's install link: `vscode:mcp/install?` and the server's definition as URL-encoded JSON. Not verified against VS Code's documentation. */
export const vscodeLink = (origin: string): string =>
  `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: APP_NAME, type: "http", url: mcpAddress(origin) }))}`;

export const claudeCodeCommand = (origin: string): string =>
  `claude mcp add --transport http alimentation ${mcpAddress(origin)}`;

/**
 * Whether an app on the maker’s servers can reach this one: only an https address on a name the internet knows.
 * Localhost, the machine’s own addresses, private networks, `.local`, `.test` and plain http are not.
 */
export function reachableFromInternet(origin: string): boolean {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  if (h.startsWith("[") || /^[0-9.]+$/.test(h)) return false;
  if (!h.includes(".")) return false;
  return !/\.(local|localhost|test|internal|lan|home|corp|invalid|example)$/.test(h);
}
