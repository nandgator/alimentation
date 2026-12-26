import { FREE_LIMITS, peopleToCsv, type Role } from "@alimentation/core";
import { DownloadIcon, PlusIcon, UploadIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import {
  type DataColumn,
  DataTable,
  EmptyState,
  PageHeader,
  ScrollStrip,
  StatusBadge,
} from "@/components/app";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { date, plural } from "@/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useWorkspace } from "../context.tsx";
import { ROLE_LABEL } from "../sections.ts";
import {
  accountState,
  canInvite,
  detailLine,
  groupPeople,
  isDisabled,
  isShow,
  type Member,
  type Show,
  showCounts,
  visibleMembers,
} from "./model.ts";
import { downloadCsv, ImportPeopleDialog } from "./PeopleImport.tsx";
import { usePersonDialogs } from "./PersonDialogs.tsx";
import { PersonPage } from "./PersonPage.tsx";
import { RoleMatrix } from "./RoleMatrix.tsx";
import { accountLabel, accountStatus, RoleBadges, useEats } from "./shared.tsx";

const SHOW_LABEL: Record<Show, string> = {
  all: "All",
  consumer: "Consumers",
  supplier: "Cooks",
  admin: "Admins",
  disabled: "Disabled",
};
const SHOW_EMPTY: Record<Show, string> = {
  all: "Nobody is here yet",
  consumer: "No consumers",
  supplier: "No cooks",
  admin: "No admins",
  disabled: "Nobody is disabled",
};

function PeopleList() {
  const ws = useWorkspace();
  const [, go] = useLocation();
  const dialogs = usePersonDialogs();
  const eats = useEats();
  const [importing, setImporting] = useState(false);
  const [showRaw, setShow] = useUrlState("show", "all");
  const show: Show = isShow(showRaw) ? showRaw : "all";
  const [action, setAction] = useUrlState("action");
  const several = ws.boot.services.filter((s) => s.archivedOn === null).length >= 2;

  // The search menu's "Add a person" arrives here with ?action=add.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the address that asked
  useEffect(() => {
    if (action === "add" && ws.writable) dialogs.add();
    if (action) setAction("");
  }, [action]);

  const members = useMemo(() => groupPeople(ws.boot.people), [ws.boot.people]);
  const counts = showCounts(members);
  const rows = visibleMembers(members, show);

  const columns = useMemo<DataColumn<Member>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        sort: (m) => m.name,
        search: (m) => `${m.name} ${detailLine(m)}`,
        cell: (m) => (
          <div className="flex min-w-0 flex-col">
            <Link
              href={`${ws.base}/people/${m.id}`}
              onClick={(e) => e.stopPropagation()}
              className="w-fit rounded-sm font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {m.name}
            </Link>
            {detailLine(m) ? (
              <span className="text-xs text-muted-foreground">{detailLine(m)}</span>
            ) : null}
          </div>
        ),
      },
      {
        id: "roles",
        header: "Roles",
        sort: (m) => m.roles.map((r) => ROLE_LABEL[r]).join(" "),
        cell: (m) => <RoleBadges roles={m.roles} />,
      },
      ...(several
        ? [
            {
              id: "eats",
              header: "Eats",
              className: "whitespace-nowrap",
              cell: (m: Member) => eats(m) || <span className="text-muted-foreground">-</span>,
            } satisfies DataColumn<Member>,
          ]
        : []),
      {
        id: "account",
        header: "Account",
        sort: (m) => accountStatus(m, dialogs.invites),
        cell: (m) => (
          <StatusBadge
            status={accountStatus(m, dialogs.invites)}
            label={accountLabel(m, dialogs.invites)}
          />
        ),
      },
      {
        // Only a member eats here, so only a member has a day they eat from; for anyone else it is left empty.
        id: "from",
        header: "Eating from",
        align: "end",
        sort: (m) => (m.roles.includes("consumer") ? (m.activeFrom ?? "") : ""),
        cell: (m) =>
          !m.roles.includes("consumer") ? null : m.activeFrom ? (
            date(m.activeFrom)
          ) : (
            <span className="text-muted-foreground">-</span>
          ),
      },
    ],
    [ws.base, several, eats, dialogs.invites],
  );

  const exportButton = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() =>
        downloadCsv(
          "people.csv",
          peopleToCsv(ws.boot.people.map((p) => ({ ...p, role: p.roles[0] as Role }))),
        )
      }
      icon={<DownloadIcon />}
      // design: beside the chips on a phone, as its icon alone; the words from a 28rem column
      className="@max-md:w-11 @max-md:gap-0 @max-md:p-0! pointer-fine:@max-md:w-7"
    >
      <span className="sr-only @md:not-sr-only">Export CSV</span>
    </Button>
  );

  return (
    <div className="flex flex-col">
      <PageHeader
        title="People"
        description="Everyone you feed, and the people who help run the kitchen."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={!ws.writable}
              onClick={() => setImporting(true)}
              icon={<UploadIcon />}
            >
              Import
            </Button>
            <Button type="button" disabled={!ws.writable} onClick={dialogs.add} icon={<PlusIcon />}>
              Add a person
            </Button>
          </>
        }
      />

      <div className="mb-3 flex items-center justify-between gap-2">
        {/* One row that scrolls like a row of tabs, with no scrollbar and a fade where more is out of sight, so a
            chip never wraps alone onto a second line. It runs out to the page's left edge and stops at Export. */}
        <ScrollStrip active={show} className="min-w-0 flex-1 mr-0 border-b-0 py-1 pr-0">
          <ToggleGroup
            aria-label="Show"
            variant="outline"
            size="sm"
            spacing={1}
            className="w-max flex-nowrap"
            value={[show]}
            onValueChange={(v) => setShow(((v[0] as Show | undefined) ?? "all") as string)}
          >
            {(Object.keys(SHOW_LABEL) as Show[]).map((s) => (
              <ToggleGroupItem
                key={s}
                value={s}
                className="shrink-0 data-[pressed]:[&>span]:text-primary-foreground aria-pressed:[&>span]:text-primary-foreground"
                aria-label={`${SHOW_LABEL[s]}, ${counts[s]}`}
              >
                {SHOW_LABEL[s]}
                <span className="text-muted-foreground tabular-nums">{counts[s]}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </ScrollStrip>
        {exportButton}
      </div>

      <DataTable
        data={rows}
        columns={columns}
        getRowId={(m) => m.id}
        caption="People"
        noun={{ one: "person", other: "people" }}
        searchLabel="Search people"
        initialSort={{ id: "name" }}
        onRowClick={(m) => go(`${ws.base}/people/${m.id}`)}
        rowLabel={(m) => m.name}
        empty={
          <EmptyState
            title={SHOW_EMPTY[show]}
            description={
              show === "all"
                ? "Choose Add a person for the people you feed, and anyone who helps run the kitchen."
                : "Nobody matches this filter."
            }
          />
        }
        mobile={{
          title: (m) => m.name,
          description: (m) =>
            [m.roles.map((r) => ROLE_LABEL[r]).join(", "), several ? eats(m) : ""]
              .filter(Boolean)
              .join(" · "),
          badge: (m) => (
            <StatusBadge
              status={accountStatus(m, dialogs.invites)}
              label={accountLabel(m, dialogs.invites)}
            />
          ),
        }}
        rowActions={(m) => (
          <>
            <DropdownMenuItem disabled={!ws.writable} onClick={() => dialogs.edit(m)}>
              Edit
            </DropdownMenuItem>
            {canInvite(m) && !isDisabled(m) ? (
              <DropdownMenuItem disabled={!ws.writable} onClick={() => dialogs.invite(m)}>
                {accountState(m, dialogs.invites) === "link-made" ? "New link" : "Invite"}
              </DropdownMenuItem>
            ) : null}
            {accountState(m, dialogs.invites) === "link-made" ? (
              <DropdownMenuItem disabled={!ws.writable} onClick={() => dialogs.cancelInvite(m)}>
                Cancel link
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            {isDisabled(m) ? (
              <DropdownMenuItem disabled={!ws.writable} onClick={() => dialogs.enable(m)}>
                Enable
              </DropdownMenuItem>
            ) : m.id === ws.boot.me.personId ? null : (
              <DropdownMenuItem
                variant="destructive"
                disabled={!ws.writable}
                onClick={() => dialogs.disable(m)}
              >
                Disable
              </DropdownMenuItem>
            )}
          </>
        )}
      />

      <p className="mt-3 text-sm text-muted-foreground">
        {ws.boot.meter
          ? `${plural(ws.boot.meter.usage.people, "person", "people")} of the free tier’s ${FREE_LIMITS.people} used. `
          : ""}
        Disabling someone keeps their history and stops new entries.
      </p>

      {ws.role === "admin" ? (
        <div className="mt-8">
          <RoleMatrix />
        </div>
      ) : null}

      {dialogs.node}
      <ImportPeopleDialog open={importing} onOpenChange={setImporting} />
    </div>
  );
}

/** People, and one person's page at `/people/:id`. */
export function People() {
  const { id } = useParams();
  return id ? <PersonPage id={id} /> : <PeopleList />;
}
