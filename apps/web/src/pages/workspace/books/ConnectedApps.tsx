import { grantableActions, ROLE_ACTIONS } from "@alimentation/core";
import {
  ChevronDownIcon,
  CodeIcon,
  CopyIcon,
  GemIcon,
  MessageCircleIcon,
  SparklesIcon,
  TerminalIcon,
  WindIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { api, getJson } from "@/api";
import {
  ConfirmAction,
  type DataColumn,
  DataTable,
  EmptyState,
  StatusBadge,
  toast,
} from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  type AppId,
  appsFor,
  type ConnectApp,
  claudeCodeCommand,
  claudeLink,
  countryOfLocale,
  mcpAddress,
  reachableFromInternet,
  vscodeLink,
} from "../../../connectApps.ts";
import { date } from "../../../format.ts";
import { regionOfZone } from "../../../region.ts";
import { useWorkspace } from "../context.tsx";
import { ROLE_LABEL } from "../sections.ts";
import { LoadProblem, Section, useLoad } from "./parts.tsx";

interface ConnectedApp {
  id: string;
  name: string;
  role: "admin" | "supplier" | "consumer";
  permissions: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  mine: boolean;
  ownerEmail?: string;
}

const ICONS: Record<AppId, ReactNode> = {
  chatgpt: <MessageCircleIcon aria-hidden="true" />,
  gemini: <GemIcon aria-hidden="true" />,
  claude: <SparklesIcon aria-hidden="true" />,
  lechat: <WindIcon aria-hidden="true" />,
  vscode: <CodeIcon aria-hidden="true" />,
  claudecode: <TerminalIcon aria-hidden="true" />,
};

/** What an app was allowed, in the words of the roles page; reading is always there. */
const allowedWords = (a: ConnectedApp): string => {
  const given = new Set(a.permissions);
  if (grantableActions(a.role).every((x) => given.has(x.id)))
    return `Everything ${ROLE_LABEL[a.role].toLowerCase() === "admin" ? "an" : "a"} ${ROLE_LABEL[a.role]} may do`;
  const more = a.permissions
    .filter((p) => p !== "read")
    .map((p) => ROLE_ACTIONS.find((x) => x.id === p)?.what ?? p);
  return more.length === 0 ? "Read only" : `Read, and: ${more.join("; ")}`;
};

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <Input
        aria-label={label}
        readOnly
        value={value}
        className="font-mono"
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button
        type="button"
        variant="outline"
        icon={<CopyIcon />}
        onClick={() =>
          void navigator.clipboard?.writeText(value).then(() => toast.success("Copied."))
        }
      >
        Copy
      </Button>
    </div>
  );
}

/** What one app needs: its own link, or the address to paste and the steps. */
function AppBody({ app, origin }: { app: ConnectApp; origin: string }) {
  const address = mcpAddress(origin);
  const link = (href: string, label: string) => (
    <Button nativeButton={false} render={<a href={href} />} className="self-start">
      {label}
    </Button>
  );
  return (
    <div className="flex flex-col gap-3 pb-3 text-sm">
      {app.id === "claude" ? (
        <>
          <p className="text-muted-foreground">
            Opens Claude with the connector filled in. You confirm it there, then sign in here and
            choose what to allow.
          </p>
          {link(claudeLink(origin), "Add to Claude")}
        </>
      ) : app.id === "vscode" ? (
        <>
          <p className="text-muted-foreground">
            Opens VS Code with the server filled in. Sign in here when it asks.
          </p>
          {link(vscodeLink(origin), "Add to VS Code")}
        </>
      ) : app.id === "claudecode" ? (
        <>
          <p className="text-muted-foreground">
            Run this in a terminal, then sign in here when it asks.
          </p>
          <CopyField label="The command" value={claudeCodeCommand(origin)} />
        </>
      ) : (
        <>
          <CopyField label="The MCP address" value={address} />
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            {app.steps?.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </>
      )}
      {app.caveat ? <p className="text-muted-foreground">{app.caveat}</p> : null}
      {app.help ? (
        <a
          href={app.help.href}
          target="_blank"
          rel="noopener noreferrer"
          className="self-start underline underline-offset-4"
        >
          {app.help.label} ↗
        </a>
      ) : null}
    </div>
  );
}

function AppRow({ app, origin }: { app: ConnectApp; origin: string }) {
  return (
    <Collapsible className="border-b last:border-b-0">
      <CollapsibleTrigger
        render={<button type="button" />}
        className="group/trigger flex min-h-11 w-full items-center gap-3 rounded-md text-left text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4"
      >
        {ICONS[app.id]}
        <span className="grow">{app.name}</span>
        <ChevronDownIcon
          aria-hidden="true"
          className="shrink-0 transition-transform group-data-[panel-open]/trigger:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <AppBody app={app} origin={origin} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The apps to connect, ordered for the kitchen's country, with the rest under More. */
function ConnectPanel() {
  const ws = useWorkspace();
  const origin = window.location.origin;
  const locale = ws.boot.workspace.locale;
  const order = appsFor(countryOfLocale(locale.language, regionOfZone, locale.timeZone));
  const reachable = reachableFromInternet(origin);
  // Off the internet only the apps on this computer can connect, and they are few: all of them are shown.
  const { shown, more } = reachable
    ? order
    : { shown: [...order.shown, ...order.more].filter((a) => !a.hosted), more: [] };
  const hostedSkipped = !reachable;
  return (
    <Section
      title="Connect an AI app"
      description="It asks you here what it may do when you connect it."
    >
      {hostedSkipped ? (
        <Alert>
          <AlertDescription>
            Claude, ChatGPT, Gemini and Le Chat run on their makers’ servers, which cannot reach
            this address ({origin}) because it is not on the internet over https. Only Claude Code
            and VS Code, which run on your own computer, can connect here.
          </AlertDescription>
        </Alert>
      ) : null}
      <div role="list" aria-label="Apps you can connect">
        {shown.map((a) => (
          <div role="listitem" key={a.id}>
            <AppRow app={a} origin={origin} />
          </div>
        ))}
      </div>
      {more.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger
            render={<button type="button" />}
            className="group/more flex min-h-11 items-center gap-2 rounded-md text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            More
            <ChevronDownIcon
              aria-hidden="true"
              className="size-4 transition-transform group-data-[panel-open]/more:rotate-180"
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div role="list" aria-label="More apps you can connect">
              {more.map((a) => (
                <div role="listitem" key={a.id}>
                  <AppRow app={a} origin={origin} />
                </div>
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </Section>
  );
}

/** The apps a person has let into this kitchen, and a way to take one away; and how to connect another. */
export function ConnectedApps() {
  const ws = useWorkspace();
  const list = useLoad(
    () => getJson<{ apps: ConnectedApp[] }>(`${ws.api}/connected-apps`),
    [ws.api],
  );
  const [ending, setEnding] = useState<ConnectedApp | null>(null);
  const apps = list.data?.apps ?? [];
  const columns: DataColumn<ConnectedApp>[] = [
    {
      id: "name",
      header: "App",
      cell: (a) => <span className="font-medium">{a.name}</span>,
      sort: (a) => a.name,
      search: (a) => a.name,
    },
    {
      id: "for",
      header: "For",
      cell: (a) => `${a.mine ? "You" : (a.ownerEmail ?? "Someone")}, as ${ROLE_LABEL[a.role]}`,
    },
    {
      id: "may",
      header: "May",
      cell: (a) => allowedWords(a),
      className: "min-w-64 whitespace-normal",
    },
    {
      id: "made",
      header: "Made",
      cell: (a) => date(a.createdAt.slice(0, 10)),
      sort: (a) => a.createdAt,
    },
    {
      id: "used",
      header: "Last used",
      cell: (a) =>
        a.revokedAt ? (
          <StatusBadge status="disabled" label="Revoked" />
        ) : a.lastUsedAt ? (
          date(a.lastUsedAt.slice(0, 10))
        ) : (
          "Never"
        ),
      sort: (a) => a.lastUsedAt ?? "",
    },
  ];
  return (
    <>
      <Section
        title="Connected apps"
        description="Apps let into this kitchen. Each acts as the person who allowed it, for what they ticked, and the history marks what it did."
      >
        <LoadProblem error={list.error} onRetry={list.reload} />
        <DataTable<ConnectedApp>
          data={apps}
          columns={columns}
          getRowId={(a) => a.id}
          caption="Connected apps"
          noun={{ one: "app", other: "apps" }}
          searchLabel="Search apps"
          searchable={apps.length > 8}
          loading={list.loading && !list.data}
          rowLabel={(a) => a.name}
          rowActions={(a) =>
            a.revokedAt ? (
              <DropdownMenuItem disabled>Already revoked</DropdownMenuItem>
            ) : (
              <DropdownMenuItem variant="destructive" onClick={() => setEnding(a)}>
                Revoke
              </DropdownMenuItem>
            )
          }
          empty={
            <EmptyState
              title="No apps connected"
              description="Connect one below. It asks you here what it may do."
            />
          }
          mobile={{
            title: (a) => a.name,
            description: (a) =>
              `${a.mine ? "You" : (a.ownerEmail ?? "Someone")}, as ${ROLE_LABEL[a.role]} · ${allowedWords(a)}`,
            trailing: (a) =>
              a.revokedAt ? <StatusBadge status="disabled" label="Revoked" /> : null,
          }}
        />
        <ConfirmAction
          level="confirm"
          open={ending !== null}
          onOpenChange={(o) => !o && setEnding(null)}
          title={`Revoke ${ending?.name ?? "this app"}?`}
          description="It stops working at once and cannot get new access. You can let it in again later."
          confirmLabel="Revoke"
          onConfirm={async () => {
            if (!ending) return;
            await api.del(`${ws.api}/connected-apps/${ending.id}`);
            toast.success(`${ending.name} no longer has access.`);
            list.reload();
          }}
        />
      </Section>
      <ConnectPanel />
    </>
  );
}
