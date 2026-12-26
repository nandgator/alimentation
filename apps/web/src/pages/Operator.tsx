import { UNLIMITED } from "@alimentation/core";
import { useState } from "react";
import { Link, useLocation } from "wouter";
import { z } from "zod";
import { api, postJson } from "@/api";
import {
  AppForm,
  CountInput,
  DataTable,
  EmptyState,
  FormDialog,
  FormField,
  NotAvailable,
  PageHeader,
  PageSkeleton,
  ScrollTabs,
  StatusBadge,
  SubmitButton,
  toast,
  useAppForm,
} from "@/components/app";
import { ConfirmAction } from "@/components/app/ConfirmAction";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { useUrlState } from "@/hooks";
import { useRead } from "@/hooks/use-read";
import { count } from "../format.ts";
import { forgetKitchen } from "../pwa.ts";
import { useSession } from "../session.tsx";
import { OutsideLayout, SignedIn } from "./outside/Layout.tsx";
import { LoadProblem } from "./outside/parts.tsx";
import { ActionProblem, useRun } from "./workspace/books/parts.tsx";

interface Limits {
  requestsPerDay: number;
  people: number;
  rows: number;
  bytes: number;
}
interface Row {
  id: string;
  slug: string;
  state: string;
  placement: string;
  createdAt: string;
  requestsToday: number;
  overSince: string | null;
  limits: Limits;
  /** Where the kitchen's older months stand: a state, a date and counts, never what they hold. */
  retention: {
    state: "none" | "due" | "offered" | "overdue";
    retainedFrom: string | null;
    liveBytes: number;
    liveRows: number;
    cuts: number;
    restored: boolean;
  };
}
interface CapacityDetail {
  capacity: number;
  used: number;
  open: boolean;
  binding: string;
  dedicated: boolean;
  mode: "shared" | "dedicated";
  signup: "open" | "invite" | "closed";
  maxWorkspacesPerAccount: number | null;
  waiting: number;
  byProjects: number;
  byRequests: number;
  inputs: {
    hostProjects: number;
    reservedProjects: number;
    accountRequestsPerDay: number;
    headroom: number;
    perWorkspaceRequestsPerDay: number;
  };
  perWorkspaceFrom: "free limits" | "CAPACITY_JSON";
  maxima: Limits;
}
interface Listing {
  capacity: CapacityDetail;
  workspaces: Row[];
}
interface Signup {
  email: string;
  requestedAt: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
}

const MB = 1024 * 1024;

const SIGNUP_WORDS = {
  open: "open: anyone signed in may start a kitchen",
  invite: "by invitation: only the operators and the emails they approve may start a kitchen",
  closed: "closed: no one may start a kitchen",
} as const;

/** What the instance can hold, and how: the sum behind the number of places, laid open. */
function CapacityFigures({ c }: { c: CapacityDetail }) {
  const i = c.inputs;
  const rows: [string, string | number][] = [
    ["Mode", c.mode],
    // On a dedicated instance the server lets only the operators make kitchens, whatever SIGNUP says.
    [
      "Signup",
      c.mode === "dedicated"
        ? "private: only the operators may start a kitchen"
        : SIGNUP_WORDS[c.signup],
    ],
    ["Kitchens one account may start", c.maxWorkspacesPerAccount ?? "no limit"],
  ];
  if (c.mode === "shared")
    rows.push(
      [
        "By the host's projects",
        `${c.byProjects} (${i.hostProjects} projects less ${i.reservedProjects} kept back)`,
      ],
      [
        "By the host's daily requests",
        `${c.byRequests} (${count(i.accountRequestsPerDay)} a day, ${i.headroom * 100}% kept for the system, over ${i.perWorkspaceRequestsPerDay} a kitchen)`,
      ],
      [
        "The per-kitchen figure comes from",
        c.perWorkspaceFrom === "CAPACITY_JSON"
          ? "CAPACITY_JSON, stated on purpose"
          : "the free limits in force (FREE_LIMITS_JSON)",
      ],
    );
  return (
    <Card>
      <CardHeader>
        <h2 className="text-lg font-semibold">Capacity</h2>
        <CardDescription>
          {c.mode === "dedicated" ? (
            <>This is a dedicated instance: it has no free places to run out of.</>
          ) : (
            <>
              {c.used} of {c.capacity} free places used · {c.open ? "open" : "full"} · held back by{" "}
              {c.binding}
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* design: a term column that is never wider than 14rem, over the rest */}
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[minmax(0,14rem)_1fr]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

const emailSchema = z.object({
  email: z.string().trim().min(1, "Enter an email").email("That does not look like an email"),
});

function Signups({ mode, onChange }: { mode: string; onChange: () => void }) {
  const list = useRead<{ requests: Signup[] }>("/api/platform/signups");
  const approving = useRun();
  const form = useAppForm(emailSchema, { email: "" });
  const approve = async (email: string) => {
    await postJson("/api/platform/signups/approve", { email });
    toast.success("Approved.");
    list.reload();
    onChange();
  };
  const requests = list.data?.requests ?? [];
  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-prose text-sm text-muted-foreground">
        {mode !== "invite"
          ? `Signup here is ${mode}, so no one needs approving. Approvals made now are kept for if it is set to invitation.`
          : "An approval lets that email start kitchens, up to the limit for one account. It is not used up."}
      </p>
      <LoadProblem error={list.error} onRetry={list.reload} />
      <ActionProblem error={approving.error} />
      <PageSkeleton loading={list.loading} variant="table">
        {list.data ? (
          <DataTable
            data={requests}
            getRowId={(r) => r.email}
            caption="Places asked for"
            searchLabel="Search emails"
            empty={
              <EmptyState
                title="No one has asked yet"
                description="Someone who asks for a place appears here, waiting for you."
              />
            }
            columns={[
              {
                id: "email",
                header: "Email",
                sort: (r) => r.email,
                search: (r) => r.email,
                cell: (r) => r.email,
              },
              {
                id: "asked",
                header: "Asked",
                sort: (r) => r.requestedAt,
                cell: (r) => (r.requestedAt ? r.requestedAt.slice(0, 10) : "-"),
              },
              {
                id: "approved",
                header: "Approved",
                sort: (r) => r.approvedAt,
                cell: (r) =>
                  r.approvedAt ? (
                    r.approvedAt.slice(0, 10)
                  ) : (
                    <StatusBadge status="pending" label="Waiting" />
                  ),
              },
              {
                id: "approve",
                header: "Approve",
                cell: (r) =>
                  r.approvedAt ? null : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={approving.busy}
                      aria-label={`Approve ${r.email}`}
                      onClick={() => void approving.run(() => approve(r.email))}
                    >
                      Approve
                    </Button>
                  ),
              },
            ]}
            mobile={{
              title: (r) => r.email,
              description: (r) =>
                r.requestedAt ? `Asked ${r.requestedAt.slice(0, 10)}` : "Not asked yet",
              trailing: (r) =>
                r.approvedAt ? (
                  <StatusBadge status="confirmed" label="Approved" />
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={approving.busy}
                    aria-label={`Approve ${r.email}`}
                    onClick={() => void approving.run(() => approve(r.email))}
                  >
                    Approve
                  </Button>
                ),
            }}
          />
        ) : null}
      </PageSkeleton>
      <Card>
        <CardHeader>
          <h2 className="text-lg font-semibold">Approve an email in advance</h2>
          <CardDescription>Before they have asked.</CardDescription>
        </CardHeader>
        <CardContent>
          <AppForm
            form={form}
            onSubmit={async (v) => {
              await approve(v.email);
              form.reset();
            }}
          >
            <FormField name="email" label="Email" required>
              {(f) => (
                <Input
                  {...f}
                  type="email"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoComplete="off"
                />
              )}
            </FormField>
            <SubmitButton busy="Approving…" className="self-start">
              Approve
            </SubmitButton>
          </AppForm>
        </CardContent>
      </Card>
    </div>
  );
}

const limit = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, "Enter a whole number")
    .refine((n) => Number(n) >= 1 && Number(n) <= max, `Enter a number from 1 to ${count(max)}`);

/** Changes what one kitchen may use. Lowering a limit below what it holds deletes nothing. */
function LimitsDialog({
  row,
  maxima,
  external,
  onClose,
  onDone,
}: {
  row: Row;
  maxima: Limits;
  external: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const maxMb = Math.floor(maxima.bytes / MB);
  const form = useAppForm(
    z.object({
      people: limit(maxima.people),
      rows: limit(maxima.rows),
      requestsPerDay: limit(maxima.requestsPerDay),
      storage: limit(maxMb),
    }),
    {
      people: String(row.limits.people),
      rows: String(row.limits.rows),
      requestsPerDay: String(row.limits.requestsPerDay),
      storage: String(Math.round(row.limits.bytes / MB)),
    },
  );
  const field = (
    name: "people" | "rows" | "requestsPerDay" | "storage",
    label: string,
    max: number,
    fixed: boolean,
  ) => (
    <FormField name={name} label={label} required description={`Up to ${count(max)}`}>
      {(f) => <CountInput {...f} disabled={fixed} />}
    </FormField>
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Edit limits: ${row.slug}`}
      description={
        <>
          Lowering a limit below what the kitchen already holds deletes nothing. The kitchen is
          shown as over its limit, and after the grace days can still read and take a copy of its
          data but not add to it.
          {external
            ? " This kitchen runs on its own database, so only its requests a day can be set."
            : ""}
        </>
      }
      formId="limits-form"
      submitLabel="Save"
      busyLabel="Saving…"
      submitting={form.formState.isSubmitting}
      dirty={form.formState.isDirty}
      onDiscard={() => form.reset()}
    >
      <AppForm
        id="limits-form"
        form={form}
        onSubmit={async (v) => {
          const body: Partial<Limits> = { requestsPerDay: Number(v.requestsPerDay) };
          if (!external) {
            body.people = Number(v.people);
            body.rows = Number(v.rows);
            body.bytes = Number(v.storage) * MB;
          }
          await postJson(`/api/platform/workspaces/${row.slug}/limits`, body);
          toast.success("Limits saved.");
          onDone();
          onClose();
        }}
      >
        {field("people", "People", maxima.people, external)}
        {field("rows", "Records", maxima.rows, external)}
        {field("requestsPerDay", "Requests a day", maxima.requestsPerDay, false)}
        {field("storage", "Storage (MB)", maxMb, external)}
      </AppForm>
    </FormDialog>
  );
}

const STATE: Record<
  string,
  { status: Parameters<typeof StatusBadge>[0]["status"]; label: string }
> = {
  ACTIVE: { status: "active", label: "Active" },
  MIGRATING: { status: "pending", label: "Migrating" },
  MOVED: { status: "projected", label: "Moved" },
  WIPING: { status: "overdue", label: "Wiping" },
};

const RETENTION = {
  none: { status: "confirmed", label: "None due" },
  due: { status: "pending", label: "Due" },
  offered: { status: "pending", label: "Offered" },
  overdue: { status: "overdue", label: "Overdue" },
} as const;

/**
 * A kitchen's requests today, and its daily limit where it has one: "463 of 5,000". A kitchen with no limit (a
 * dedicated instance's, a placeholder of a billion) has only the count (P-OP-01).
 */
function requestWords(w: Row): string {
  return w.limits.requestsPerDay >= UNLIMITED.requestsPerDay
    ? count(w.requestsToday)
    : `${count(w.requestsToday)} of ${count(w.limits.requestsPerDay)}`;
}

function KitchensTab({ data, onChange }: { data: Listing; onChange: () => void }) {
  const [, go] = useLocation();
  const [editing, setEditing] = useState<Row | null>(null);
  const [wiping, setWiping] = useState<Row | null>(null);
  const release = useRun();
  return (
    <>
      <ActionProblem error={release.error} />
      <DataTable
        data={data.workspaces}
        getRowId={(w) => w.id}
        caption="Kitchens"
        searchLabel="Search addresses"
        empty={
          <EmptyState
            title="No kitchens yet"
            description="Kitchens that are started here are listed with their limits."
          />
        }
        initialSort={{ id: "address" }}
        columns={[
          {
            id: "address",
            header: "Address",
            sort: (w) => w.slug,
            search: (w) => w.slug,
            // A long address breaks rather than widen the table past its column (T-F05).
            className: "min-w-28 whitespace-normal [overflow-wrap:anywhere]",
            cell: (w) => (
              <Link
                href={`/w/${w.slug}`}
                onClick={(e) => e.stopPropagation()}
                className="font-medium underline-offset-4 hover:underline"
              >
                {w.slug}
              </Link>
            ),
          },
          {
            id: "state",
            header: "State",
            sort: (w) => w.state,
            facet: { label: "State", value: (w) => STATE[w.state]?.label ?? w.state },
            cell: (w) => (
              <StatusBadge
                status={STATE[w.state]?.status ?? "projected"}
                label={STATE[w.state]?.label ?? w.state}
              />
            ),
          },
          { id: "where", header: "Where", sort: (w) => w.placement, cell: (w) => w.placement },
          {
            id: "requests",
            header: "Requests today",
            align: "end",
            sort: (w) => w.requestsToday,
            cell: (w) => requestWords(w),
          },
          {
            id: "over",
            header: "Over since",
            sort: (w) => w.overSince,
            cell: (w) => w.overSince ?? "-",
          },
          {
            id: "older",
            header: "Older months",
            className: "min-w-40 whitespace-normal",
            cell: (w) => (
              <span className="flex flex-col items-start gap-1">
                <StatusBadge
                  status={RETENTION[w.retention.state].status}
                  label={RETENTION[w.retention.state].label}
                />
                <span className="text-xs text-muted-foreground">
                  {w.retention.retainedFrom ? `from ${w.retention.retainedFrom}, ` : ""}
                  {w.retention.liveRows} entries, {w.retention.cuts} handed over
                  {w.retention.restored ? ", restored: can be handed over again" : ""}
                </span>
              </span>
            ),
          },
        ]}
        mobile={{
          title: (w) => w.slug,
          description: (w) => `${w.placement} · ${requestWords(w)} requests today`,
          badge: (w) => (
            <StatusBadge
              status={STATE[w.state]?.status ?? "projected"}
              label={STATE[w.state]?.label ?? w.state}
            />
          ),
        }}
        rowLabel={(w) => w.slug}
        // The whole row opens the kitchen, as its address does (T-OP-01).
        onRowClick={(w) => go(`/w/${w.slug}`)}
        rowActions={(w) => (
          <>
            {w.state === "ACTIVE" && !data.capacity.dedicated ? (
              <DropdownMenuItem onClick={() => setEditing(w)}>Edit limits</DropdownMenuItem>
            ) : null}
            {w.state === "MIGRATING" ? (
              <DropdownMenuItem
                onClick={() =>
                  void release.run(async () => {
                    await api.post(`/api/platform/workspaces/${w.slug}/release`);
                    toast.success("Released: writing is open again.");
                    onChange();
                  })
                }
              >
                Release
              </DropdownMenuItem>
            ) : null}
            {/* The way out for a kitchen that will not open, so its own Your data page cannot be reached. */}
            <DropdownMenuItem variant="destructive" onClick={() => setWiping(w)}>
              Delete kitchen
            </DropdownMenuItem>
          </>
        )}
      />
      {wiping ? (
        <ConfirmAction
          level="typed"
          open
          onOpenChange={(o) => {
            if (!o) setWiping(null);
          }}
          title="Delete this kitchen for good?"
          description="The keys are destroyed, then the database and every record of who was in it. Nothing in it can be read afterwards, by anyone. This cannot be undone."
          phrase={wiping.slug}
          confirmLabel="Delete for good"
          cancelLabel="Keep it"
          onConfirm={async () => {
            const r = await postJson<{ done: boolean; retry?: string }>(
              `/api/platform/workspaces/${wiping.slug}/wipe`,
              {},
            );
            void forgetKitchen(wiping.slug);
            onChange();
            if (!r.done) throw new Error(r.retry ?? "Started. The rest is removed shortly.");
            toast.success("Kitchen deleted.");
          }}
        />
      ) : null}
      {editing ? (
        <LimitsDialog
          key={editing.id}
          row={editing}
          maxima={data.capacity.maxima}
          external={editing.placement === "external"}
          onClose={() => setEditing(null)}
          onDone={onChange}
        />
      ) : null}
    </>
  );
}

interface OrganisationRow {
  id: string;
  name: string;
  createdAt: string;
  members: number;
  kitchens: number;
}

/** Every organisation on the service, as counts and no names of people, with a way to end one. */
function OrganisationsTab() {
  const list = useRead<{ organisations: OrganisationRow[] }>("/api/platform/organisations");
  const [ending, setEnding] = useState<OrganisationRow | null>(null);
  return (
    <>
      <LoadProblem error={list.error} onRetry={list.reload} />
      <PageSkeleton loading={list.loading} variant="table">
        {list.data ? (
          <DataTable
            data={list.data.organisations}
            getRowId={(o) => o.id}
            caption="Organisations"
            searchLabel="Search organisations"
            noun={{ one: "organisation", other: "organisations" }}
            initialSort={{ id: "name" }}
            empty={
              <EmptyState
                title="No organisations"
                description="An organisation is a head office over several kitchens. Someone starts one from their kitchens page."
              />
            }
            columns={[
              {
                id: "name",
                header: "Name",
                sort: (o) => o.name,
                search: (o) => o.name,
                cell: (o) => o.name,
              },
              {
                id: "kitchens",
                header: "Kitchens sharing",
                align: "end",
                sort: (o) => o.kitchens,
                cell: (o) => o.kitchens,
              },
              {
                id: "members",
                header: "In the head office",
                align: "end",
                sort: (o) => o.members,
                cell: (o) => o.members,
              },
              {
                id: "since",
                header: "Started",
                sort: (o) => o.createdAt,
                cell: (o) => o.createdAt.slice(0, 10),
              },
            ]}
            mobile={{
              title: (o) => o.name,
              description: (o) => `${o.kitchens} kitchens · ${o.members} in the head office`,
            }}
            rowLabel={(o) => o.name}
            rowActions={(o) => (
              <DropdownMenuItem variant="destructive" onClick={() => setEnding(o)}>
                End organisation
              </DropdownMenuItem>
            )}
          />
        ) : null}
      </PageSkeleton>
      {ending ? (
        <ConfirmAction
          level="typed"
          open
          onOpenChange={(o) => {
            if (!o) setEnding(null);
          }}
          title={`End ${ending.name}?`}
          description="Its head office loses the page and the kitchens stop sharing their totals. No kitchen is touched."
          phrase={ending.name}
          confirmLabel="End the organisation"
          cancelLabel="Keep it"
          onConfirm={async () => {
            await api.del(`/api/platform/organisations/${ending.id}`);
            toast.success(`${ending.name} has ended.`);
            list.reload();
          }}
        />
      ) : null}
    </>
  );
}

/** `/app/operator`: for whoever runs the service: its kitchens and their limits, who has asked for a place, and its capacity. */
/** What a housekeeping run did, in words: the counts that are not zero, and anything that needs a person. */
function housekeepingWords(r: Record<string, unknown>): { done: string; problems: string[] } {
  const n = (k: string) => (typeof r[k] === "number" ? (r[k] as number) : 0);
  const things: [string, string, string][] = [
    ["wipesFinished", "wipe finished", "wipes finished"],
    ["wipedAgain", "kitchen wiped again after a restore", "kitchens wiped again after a restore"],
    ["movedCopiesWiped", "moved copy wiped", "moved copies wiped"],
    ["oldCopiesRemoved", "old copy removed", "old copies removed"],
    ["stalledMovesReleased", "stalled move released", "stalled moves released"],
    ["archivesReconciled", "hand-over settled", "hand-overs settled"],
    ["offersExpired", "offer expired", "offers expired"],
    ["usageRowsPruned", "old usage count dropped", "old usage counts dropped"],
    ["invitesPruned", "old invitation dropped", "old invitations dropped"],
  ];
  const did = things
    .filter(([k]) => n(k) > 0)
    .map(([k, one, many]) => `${n(k)} ${n(k) === 1 ? one : many}`);
  const problems: string[] = [];
  const attention = Array.isArray(r.needAttention) ? (r.needAttention as string[]) : [];
  if (attention.length > 0) problems.push(`Needs a look: ${attention.join(", ")}.`);
  const errors = Array.isArray(r.errors) ? (r.errors as string[]) : [];
  if (errors.length > 0) problems.push(`Went wrong: ${errors.join("; ")}.`);
  return {
    done:
      did.length > 0
        ? `Housekeeping done: ${did.join(", ")}.`
        : "Housekeeping done: nothing needed doing.",
    problems,
  };
}

export function Operator() {
  const { me } = useSession();
  const list = useRead<Listing>(me?.operator ? "/api/platform/workspaces" : null);
  const housekeeping = useRun();
  const [tab, setTab] = useUrlState("tab", "kitchens");
  return (
    <OutsideLayout>
      <SignedIn>
        {me && !me.operator ? (
          <NotAvailable
            title="This is for the operator"
            backTo="/app"
            backLabel="Go to your kitchens"
          >
            Only whoever runs this service can open this page.
          </NotAvailable>
        ) : (
          <>
            <PageHeader
              title="Operator"
              description="The kitchens on this service, who has asked for a place, and how much room is left."
              actions={
                <>
                  <Button variant="ghost" nativeButton={false} render={<Link href="/app?all" />}>
                    Your kitchens
                  </Button>
                  <Button
                    variant="outline"
                    loading={housekeeping.busy}
                    loadingText="Running…"
                    onClick={() =>
                      void housekeeping.run(async () => {
                        const r = await postJson<Record<string, unknown>>(
                          "/api/platform/housekeeping",
                        );
                        const said = housekeepingWords(r);
                        if (said.problems.length > 0)
                          toast.error(`${said.done} ${said.problems.join(" ")}`, {
                            duration: 10_000,
                          });
                        else toast.success(said.done);
                        list.reload();
                      })
                    }
                  >
                    Run housekeeping
                  </Button>
                </>
              }
            />
            <div className="flex flex-col gap-4">
              <LoadProblem error={list.error} onRetry={list.reload} />
              <ActionProblem error={housekeeping.error} />
              <PageSkeleton loading={list.loading} variant="table">
                {list.data ? (
                  <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
                    <ScrollTabs value={tab} aria-label="Operator">
                      <TabsTrigger value="kitchens">Kitchens</TabsTrigger>
                      <TabsTrigger value="people">People</TabsTrigger>
                      <TabsTrigger value="organisations">Organisations</TabsTrigger>
                      <TabsTrigger value="settings">Settings</TabsTrigger>
                    </ScrollTabs>
                    <TabsContent value="kitchens" className="flex flex-col gap-4 pt-4">
                      <KitchensTab data={list.data} onChange={list.reload} />
                    </TabsContent>
                    <TabsContent value="people" className="pt-4">
                      <Signups mode={list.data.capacity.signup} onChange={list.reload} />
                    </TabsContent>
                    <TabsContent value="organisations" className="flex flex-col gap-4 pt-4">
                      <OrganisationsTab />
                    </TabsContent>
                    <TabsContent value="settings" className="pt-4">
                      <CapacityFigures c={list.data.capacity} />
                    </TabsContent>
                  </Tabs>
                ) : null}
              </PageSkeleton>
            </div>
          </>
        )}
      </SignedIn>
    </OutsideLayout>
  );
}
