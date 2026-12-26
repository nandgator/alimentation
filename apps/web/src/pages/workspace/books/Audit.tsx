import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FileUpIcon,
  ListFilterIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { getJson } from "@/api";
import { DateField, EmptyState, PageHeader, PageSkeleton } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { date } from "@/format";
import { useIsNarrow } from "@/hooks/use-media-query";
import { useRead } from "@/hooks/use-read";
import { useUrlState } from "@/hooks/use-url-state";
import { cn } from "@/lib/utils";
import { useWorkspace } from "../context.tsx";
import { ROLE_LABEL } from "../sections.ts";
import {
  ACTIONS,
  type ActionKey,
  type AuditEntry,
  actionKey,
  actionWords,
  changesOf,
  dayOf,
  dayWords,
  entityWords,
  filterEntries,
  groupByDay,
  SYSTEM,
  timeWords,
} from "./auditWords.ts";
import { LoadProblem } from "./parts.tsx";

/** How many the page asks the server for at a time: the most it gives. */
const FETCH = 500;
/** How many rows are on a page of the trail. */
const PAGE = 50;

const ACTION_LOOK: Record<ActionKey, { icon: typeof PlusIcon; tone: string }> = {
  added: { icon: PlusIcon, tone: "bg-muted text-foreground" },
  changed: { icon: PencilIcon, tone: "bg-muted text-foreground" },
  removed: { icon: Trash2Icon, tone: "border-destructive/40 bg-background text-destructive" },
  imported: { icon: FileUpIcon, tone: "bg-muted text-foreground" },
};

/** What was done: an icon and a word, never colour alone. */
function ActionBadge({ entry }: { entry: AuditEntry }) {
  const look = ACTION_LOOK[actionKey(entry)];
  const Icon = look.icon;
  return (
    <Badge variant="secondary" className={look.tone}>
      <Icon aria-hidden="true" data-icon="inline-start" />
      {actionWords(entry)}
    </Badge>
  );
}

/** One entry in full: who, when, what, and the fields that changed. */
function Detail({
  entry,
  onClose,
  who,
  timeZone,
}: {
  entry: AuditEntry | null;
  onClose: () => void;
  who: (e: AuditEntry) => string;
  timeZone: string;
}) {
  const narrow = useIsNarrow();
  const shown = useMemo(() => (entry ? changesOf(entry) : []), [entry]);
  const when = entry
    ? `${dayWords(dayOf(entry.at, timeZone), dayOf(new Date().toISOString(), timeZone))}, ${timeWords(entry.at, timeZone)}`
    : "";
  return (
    <Sheet open={entry !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side={narrow ? "bottom" : "right"}
        className="max-h-dvh overflow-y-auto sm:max-w-lg"
      >
        {entry ? (
          <>
            <SheetHeader>
              <SheetTitle>
                {actionWords(entry)}: {entityWords(entry.table)}
              </SheetTitle>
              <SheetDescription>
                {who(entry)}
                {entry.via ? " (through an AI agent)" : ""} · {when}
              </SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-4">
              {shown.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No details were kept for this entry.
                </p>
              ) : (
                <Table aria-label="What changed">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Field</TableHead>
                      {entry.action !== "INSERT" ? <TableHead>Before</TableHead> : null}
                      {entry.action !== "DELETE" ? <TableHead>After</TableHead> : null}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((c) => (
                      <TableRow key={c.field}>
                        <TableCell className="font-medium whitespace-normal">{c.field}</TableCell>
                        {entry.action !== "INSERT" ? (
                          <TableCell className="break-words whitespace-normal text-muted-foreground">
                            {c.before}
                          </TableCell>
                        ) : null}
                        {entry.action !== "DELETE" ? (
                          <TableCell className="break-words whitespace-normal">{c.after}</TableCell>
                        ) : null}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export function Audit() {
  const ws = useWorkspace();
  const tz = ws.boot.workspace.timeZone;
  const narrow = useIsNarrow();
  // The filters, and the page, live in the address (NAV-16): a link to a search is a search.
  const [q, setQ] = useUrlState("q");
  const [person, setPerson] = useUrlState("person");
  const [action, setAction] = useUrlState("action");
  const [entity, setEntity] = useUrlState("entity");
  const [from, setFrom] = useUrlState("from");
  const [to, setTo] = useUrlState("to");
  const [pageText, setPage] = useUrlState("page", "1");
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const [filtering, setFiltering] = useState(false);

  // The newest entries first; "Show older" asks for the ones before the last seen.
  const [before, setBefore] = useState<number | null>(null);
  const [seen, setSeen] = useState<AuditEntry[]>([]);
  const [lastBatch, setLastBatch] = useState(0);
  const batch = `${ws.api}/audit?limit=${FETCH}${before ? `&before=${before}` : ""}`;
  const res = useRead<AuditEntry[]>(batch, async () => {
    const rows = await getJson<AuditEntry[]>(batch);
    setSeen((prev) => (before ? [...prev, ...rows] : rows));
    setLastBatch(rows.length);
    return rows;
  });
  // The list is built as each page lands, so what counts here is whether a read is on its way.
  const reading = res.loading || res.refreshing;
  const more = lastBatch === FETCH;

  // A person who holds several roles is named with the one they had on: "Priya (as Cook)".
  const who = (e: AuditEntry) => {
    if (!e.actor) return "System";
    const roles = ws.boot.people.find((p) => p.id === e.actor)?.roles ?? [];
    return e.actedAs && roles.length > 1
      ? `${ws.nameOf(e.actor)} (as ${ROLE_LABEL[e.actedAs]})`
      : ws.nameOf(e.actor);
  };
  const filter = useMemo(
    () => ({ q, person, action: (action || "") as ActionKey | "", entity, from, to }),
    [q, person, action, entity, from, to],
  );
  const matching = useMemo(
    () => filterEntries(seen, filter, ws.nameOf, tz),
    [seen, filter, ws.nameOf, tz],
  );
  const pages = Math.max(1, Math.ceil(matching.length / PAGE));
  const page = Math.min(Math.max(1, Number.parseInt(pageText, 10) || 1), pages);
  const rows = matching.slice((page - 1) * PAGE, page * PAGE);
  const first = matching.length === 0 ? 0 : (page - 1) * PAGE + 1;
  const last = Math.min(matching.length, page * PAGE);
  const today = dayOf(new Date().toISOString(), tz);
  const groups = useMemo(() => groupByDay(rows, tz), [rows, tz]);

  // The choices come from what has been loaded: who acted, and which kinds of record changed.
  const actors = useMemo(
    () => [...new Set(seen.flatMap((e) => (e.actor ? [e.actor] : [])))],
    [seen],
  );
  const hasSystem = seen.some((e) => e.actor === null);
  const entities = useMemo(
    () =>
      [...new Set(seen.map((e) => e.table))].sort((a, b) =>
        entityWords(a).localeCompare(entityWords(b)),
      ),
    [seen],
  );
  const filtered = Boolean(q || person || action || entity || from || to);
  /** A new filter starts on the first page. */
  const set = (apply: (v: string) => void) => (v: string) => {
    apply(v);
    setPage("1");
  };
  const clear = () => {
    for (const s of [setQ, setPerson, setAction, setEntity, setFrom, setTo, setPage]) s("");
  };

  /** What is chosen besides the search: the count on the phone's Filters button. */
  const chosen = [person, action, entity, from, to].filter(Boolean).length;
  // design: on a tablet and a desktop the selects and the two dates are one row under the search, named for
  // assistive technology rather than labelled on screen (T-AUDIT-01); on a phone the same go in the Filters sheet
  const pickers = (
    <>
      <Dropdown
        aria-label="Person"
        className="w-auto"
        value={person}
        onChange={(e) => set(setPerson)(e.target.value)}
      >
        <option value="">Everyone</option>
        {actors.map((id) => (
          <option key={id} value={id}>
            {ws.nameOf(id)}
          </option>
        ))}
        {hasSystem ? <option value={SYSTEM}>System</option> : null}
      </Dropdown>
      <Dropdown
        aria-label="Action"
        className="w-auto"
        value={action}
        onChange={(e) => set(setAction)(e.target.value)}
      >
        <option value="">Any action</option>
        {ACTIONS.map((a) => (
          <option key={a.key} value={a.key}>
            {a.label}
          </option>
        ))}
      </Dropdown>
      <Dropdown
        aria-label="Kind of record"
        className="w-auto"
        value={entity}
        onChange={(e) => set(setEntity)(e.target.value)}
      >
        <option value="">Any record</option>
        {entities.map((t) => (
          <option key={t} value={t}>
            {entityWords(t)}
          </option>
        ))}
      </Dropdown>
      <DateField
        label="From date"
        aria-label={`From ${from ? date(from) : "any day"}`}
        value={from}
        max={to || undefined}
        today={today}
        placeholder="From any day"
        onChange={set(setFrom)}
        className="w-auto"
      />
      <DateField
        label="To date"
        aria-label={`To ${to ? date(to) : "any day"}`}
        value={to}
        min={from || undefined}
        today={today}
        placeholder="To any day"
        onChange={set(setTo)}
        className="w-auto"
      />
    </>
  );

  return (
    <>
      <PageHeader
        title="Audit"
        description="Every change, who made it and when. Names and notes appear as “(encrypted)”: the trail itself holds no readable details."
      />
      <LoadProblem error={res.error} onRetry={res.reload} />
      <PageSkeleton loading={reading && seen.length === 0 && !res.error} variant="table">
        {seen.length === 0 && !reading ? (
          <EmptyState
            title="Nothing has been recorded yet"
            description="Every change made in this kitchen shows here, with who made it."
          />
        ) : (
          <div className="flex flex-col gap-4">
            <div
              role="search"
              aria-label="Filter the audit trail"
              className="flex flex-wrap items-center gap-2"
            >
              <InputGroup className={narrow ? "w-auto min-w-0 flex-1" : "w-full sm:max-w-xs"}>
                <InputGroupAddon>
                  <SearchIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label="Search the trail"
                  placeholder="Search the trail…"
                  value={q}
                  onChange={(e) => set(setQ)(e.target.value)}
                />
              </InputGroup>
              {narrow ? (
                // design: on a phone the search stays and the rest is one button, which opens a sheet and counts
                // what is set (P-AUDIT-01)
                <Button
                  type="button"
                  variant={chosen > 0 ? "secondary" : "outline"}
                  onClick={() => setFiltering(true)}
                  icon={<ListFilterIcon />}
                  aria-label={chosen > 0 ? `Filters, ${chosen} set` : "Filters"}
                >
                  Filters
                  {chosen > 0 ? (
                    <Badge className="ml-0.5 tabular-nums" aria-hidden="true">
                      {chosen}
                    </Badge>
                  ) : null}
                </Button>
              ) : (
                <>
                  {pickers}
                  {filtered ? (
                    <Button type="button" variant="ghost" onClick={clear}>
                      Clear filters
                    </Button>
                  ) : null}
                </>
              )}
            </div>
            {narrow ? (
              <Sheet open={filtering} onOpenChange={setFiltering}>
                <SheetContent
                  side="bottom"
                  className="max-h-[90dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]"
                >
                  <SheetHeader>
                    <SheetTitle>Filters</SheetTitle>
                    <SheetDescription className="sr-only">
                      Narrow the trail by who, what and when.
                    </SheetDescription>
                  </SheetHeader>
                  <div className="flex flex-col gap-3 px-4 [&_[data-slot=button]]:w-full [&_[data-slot=select-trigger]]:w-full">
                    {pickers}
                  </div>
                  <div className="flex gap-2 px-4 pb-4">
                    <Button
                      type="button"
                      variant="outline"
                      className="flex-1"
                      disabled={chosen === 0}
                      onClick={() => {
                        for (const f of [setPerson, setAction, setEntity, setFrom, setTo]) f("");
                        setPage("1");
                      }}
                    >
                      Clear filters
                    </Button>
                    <Button type="button" className="flex-1" onClick={() => setFiltering(false)}>
                      Show {matching.length}
                      {more ? "+" : ""}
                    </Button>
                  </div>
                </SheetContent>
              </Sheet>
            ) : null}

            {matching.length === 0 ? (
              <EmptyState
                title="Nothing matches"
                description={
                  more
                    ? "Try a different search, or show older entries."
                    : "Try a different search or clear the filters."
                }
                action={
                  filtered ? (
                    <Button type="button" variant="outline" onClick={clear}>
                      Clear filters
                    </Button>
                  ) : undefined
                }
              />
            ) : narrow ? (
              <div className="flex flex-col gap-4">
                {groups.map((g) => (
                  <section key={g.day} aria-label={dayWords(g.day, today)}>
                    <h2 className="sticky top-14 z-10 -mx-1 bg-background/95 px-1 py-1.5 text-sm font-semibold">
                      {dayWords(g.day, today)}
                    </h2>
                    <ul className="flex flex-col gap-2">
                      {g.entries.map((e) => (
                        <li key={e.id}>
                          <button
                            type="button"
                            onClick={() => setOpen(e)}
                            className="flex w-full flex-col gap-1 rounded-lg border bg-card p-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                          >
                            <span className="flex items-center justify-between gap-2">
                              <span className="font-medium">{entityWords(e.table)}</span>
                              <ActionBadge entry={e} />
                            </span>
                            <span className="text-sm text-muted-foreground">
                              {who(e)} · {timeWords(e.at, tz)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border">
                <Table aria-label="Audit trail">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-24">Time</TableHead>
                      <TableHead>Who</TableHead>
                      <TableHead>What</TableHead>
                      <TableHead>Record</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {groups.map((g) => (
                      <GroupRows key={g.day} day={dayWords(g.day, today)}>
                        {g.entries.map((e) => (
                          // The whole row opens the entry, as a DataTable row does; the button in it is for the
                          // keyboard (T-AUDIT-01).
                          <TableRow
                            key={e.id}
                            className="h-11 cursor-pointer pointer-fine:h-auto"
                            onClick={() => setOpen(e)}
                          >
                            <TableCell className="tabular-nums text-muted-foreground">
                              {timeWords(e.at, tz)}
                            </TableCell>
                            <TableCell>{who(e)}</TableCell>
                            <TableCell>
                              <ActionBadge entry={e} />
                            </TableCell>
                            <TableCell>
                              <button
                                type="button"
                                onClick={() => setOpen(e)}
                                className="rounded-sm text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                              >
                                {entityWords(e.table)}
                                <span className="sr-only">
                                  , {actionWords(e)} at {timeWords(e.at, tz)}: details
                                </span>
                              </button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </GroupRows>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <p aria-live="polite" className="tabular-nums">
                {matching.length === 0
                  ? "No entries"
                  : `${first}-${last} of ${matching.length}${more ? "+" : ""}`}
                {more ? " (the newest are loaded)" : ""}
              </p>
              <div className="flex items-center gap-1">
                {more ? (
                  <Button
                    type="button"
                    variant="outline"
                    loading={reading}
                    loadingText="Loading…"
                    onClick={() => setBefore(seen.at(-1)?.id ?? null)}
                  >
                    Show older entries
                  </Button>
                ) : null}
                {pages > 1 ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label="Previous page"
                      disabled={page <= 1}
                      onClick={() => setPage(String(page - 1))}
                      icon={<ChevronLeftIcon />}
                    ></Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label="Next page"
                      disabled={page >= pages}
                      onClick={() => setPage(String(page + 1))}
                      icon={<ChevronRightIcon />}
                    ></Button>
                  </>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </PageSkeleton>
      <Detail entry={open} onClose={() => setOpen(null)} who={who} timeZone={tz} />
    </>
  );
}

/** A day's heading as a row that spans the table, and the day's rows under it. */
function GroupRows({ day, children }: { day: string; children: ReactNode }) {
  return (
    <>
      <TableRow className={cn("bg-muted/50 hover:bg-muted/50")}>
        <TableHead colSpan={4} scope="colgroup" className="h-9 font-semibold text-foreground">
          {day}
        </TableHead>
      </TableRow>
      {children}
    </>
  );
}
