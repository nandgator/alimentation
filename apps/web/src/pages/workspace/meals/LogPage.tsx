import {
  addMonths,
  type IsoDate,
  type LogEntryDto,
  monthEnd,
  monthStart,
} from "@alimentation/core";
import {
  CircleDashedIcon,
  ClockIcon,
  MoreHorizontalIcon,
  PencilIcon,
  TrashIcon,
} from "lucide-react";
import { useState } from "react";
import { api, postJson } from "@/api";
import { EmptyState, PageHeader, PageSkeleton, RequestList, toast } from "@/components/app";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useUrlState } from "@/hooks";
import { useRead } from "@/hooks/use-read";
import { cn } from "@/lib/utils";
import { type Intent, intentsFor, type LogBody } from "../../../logForm.ts";
import type { PlateRule } from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";
import { fullDay, relativeDay, shortDay } from "../today/days.ts";
import { LoadError } from "../today/LoadError.tsx";
import { byDay, entryTitle, entryTitleParts, lateShort, lateWords } from "./entries.ts";
import { INTENT_COPY, intentOfEntry } from "./intents.ts";
import { LogDialog } from "./LogDialog.tsx";
import { intentIcon } from "./LogMenu.tsx";
import { useAsks } from "./useAsks.ts";

const bodyOf = (e: LogEntryDto): LogBody => ({
  date: e.date,
  personId: e.personId,
  allConsumers: e.allConsumers,
  action: e.action,
  serviceId: e.serviceId,
  itemId: e.itemId,
  swapTo: e.swapTo,
  qty: e.qty,
  specialId: e.specialId,
  note: e.note,
});

/**
 * Meals: what has been logged, and the ways to log more (FRM-16). The intents come first, as buttons in a person's
 * own words (skip a meal, add an extra, change a meal); each opens a short form. Under them the entries, a day at a
 * time, each with a menu to change or remove it. A removal acts at once and offers Undo.
 */
export function LogPage() {
  const ws = useWorkspace();
  const { boot } = ws;
  const mine = ws.role === "consumer";
  const rule: PlateRule = boot.policy.plateChanges?.who ?? "direct";
  const intents = intentsFor(ws.role, rule);
  const [view, setView] = useUrlState("view", "log");
  const [who, setWho] = useUrlState("who", "");
  const [dialog, setDialog] = useState<Intent | null>(null);
  const [editing, setEditing] = useState<LogEntryDto | null>(null);

  const from = monthStart(addMonths(boot.currentMonth, -1));
  const to = monthEnd(addMonths(boot.currentMonth, 1));
  const list = useRead<LogEntryDto[]>(`${ws.api}/log?from=${from}&to=${to}`);
  const { mutate, reload } = list;
  const asks = useAsks(reload);
  const waiting = boot.requests.filter((r) => r.status === "pending").length;
  const showAsks = view === "asks" && boot.requests.length > 0;
  const consumers = boot.people.filter((p) => p.consumer);

  const shown = (list.data ?? []).filter((e) => !who || e.allConsumers || e.personId === who);
  const days = byDay(shown, ws.nameOf);
  const may = (e: LogEntryDto) => ws.writable && (ws.role === "admin" || e.by === "You");

  const remove = async (e: LogEntryDto) => {
    mutate((l) => l.filter((x) => x.id !== e.id));
    try {
      await api.del(`${ws.api}/log/${e.id}`);
      toast.undo("Entry removed.", () => {
        postJson(`${ws.api}/log`, bodyOf(e)).then(
          () => {
            reload();
          },
          (err: Error) => toast.error(err.message),
        );
      });
    } catch (err) {
      mutate((l) => [...l, e]);
      toast.error(err instanceof Error ? err.message : "That did not work. Try again.");
    }
  };

  return (
    <div className="flex flex-col">
      <PageHeader
        title={mine ? "My meals" : "Meals"}
        description={
          mine
            ? rule === "staff"
              ? "Skip a meal, add an extra or join a special. Your cook records changes to your plate."
              : "Skip a meal, add an extra, change your plate or join a special. What you have logged is below."
            : "What has been logged for the kitchen's people, and the days the kitchen is off."
        }
      />

      {intents.length > 0 ? (
        // design: two to a row on a phone, the first (the primary) across both when the count is odd (P-MMEALS-01)
        <div
          className="mb-6 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
          role="group"
          aria-label="Log"
        >
          {intents.map((i, n) => {
            const Icon = intentIcon(i);
            return (
              <Button
                key={i}
                variant={n === 0 ? "default" : "outline"}
                disabled={!ws.writable}
                onClick={() => setDialog(i)}
                className={cn("min-w-0", n === 0 && intents.length % 2 === 1 && "col-span-2")}
              >
                <Icon aria-hidden="true" data-icon="inline-start" />
                {INTENT_COPY[i].action}
              </Button>
            );
          })}
        </div>
      ) : null}

      {boot.requests.length > 0 ? (
        <ToggleGroup
          variant="outline"
          aria-label="Show"
          className="mb-4"
          value={[showAsks ? "asks" : "log"]}
          onValueChange={(v: string[]) => v[0] && setView(v[0])}
        >
          <ToggleGroupItem value="log">Log</ToggleGroupItem>
          <ToggleGroupItem value="asks">
            {waiting > 0 ? `Asks (${waiting} waiting)` : "Asks"}
          </ToggleGroupItem>
        </ToggleGroup>
      ) : null}

      {showAsks ? (
        <RequestList
          requests={boot.requests}
          words={boot}
          today={boot.today as IsoDate}
          nameOf={ws.nameOf}
          canDecide={ws.role !== "consumer" && ws.writable}
          myId={boot.me.personId}
          busyId={asks.busyId}
          onAccept={(id) => void asks.accept(id)}
          onDecline={(id, note) => void asks.decline(id, note)}
          onWithdraw={(id) => void asks.withdraw(id)}
        />
      ) : null}

      {!showAsks && !mine && (list.data?.length ?? 0) > 0 ? (
        <div className="mb-4">
          <Dropdown aria-label="Person" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Everyone</option>
            {consumers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Dropdown>
        </div>
      ) : null}

      {list.error ? (
        <div className="mb-4">
          <LoadError error={list.error} what="the entries" onRetry={list.reload} />
        </div>
      ) : null}

      <PageSkeleton loading={!showAsks && !list.data && !list.error} variant="list">
        {!showAsks && list.data && days.length === 0 ? (
          <EmptyState
            title={who ? "Nothing logged for this person" : "Nothing logged yet"}
            description={
              mine
                ? "When you skip a meal or add an extra it will show here."
                : "Skips, extras and days the kitchen is off will show here."
            }
          />
        ) : null}
        {(showAsks ? [] : days).map((d) => (
          <section key={d.date} aria-labelledby={`day-${d.date}`} className="mb-4">
            <h2
              id={`day-${d.date}`}
              className="sticky top-14 z-10 flex items-baseline gap-2 bg-background py-2 text-sm font-semibold"
            >
              {relativeDay(d.date, boot.today)}
              {/* The full date only where the first part is a word ("Today"), or the year is not this one. */}
              {relativeDay(d.date, boot.today) !== shortDay(d.date) ||
              d.date.slice(0, 4) !== boot.today.slice(0, 4) ? (
                <span className="font-normal text-muted-foreground">{fullDay(d.date)}</span>
              ) : null}
            </h2>
            <ul className="divide-y rounded-xl border bg-card">
              {d.entries.map((e) => {
                const parts = entryTitleParts(boot, e);
                const title = entryTitle(boot, e);
                const late = lateWords(e.lateByDays);
                const Icon = intentIcon(intentOfEntry(e));
                const forWhom = e.allConsumers
                  ? "Everyone"
                  : e.personId
                    ? ws.nameOf(e.personId)
                    : "";
                const detail = [
                  !mine ? forWhom : null,
                  e.by !== "You" && mine ? `Added by ${e.by}` : null,
                  e.note,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li key={e.id} className="flex items-center gap-3 p-3">
                    <Icon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                    {/* Every entry is at least as tall as two lines: what it did (on two lines rather than cut, where
                        a phone is narrow), then who and why, cut short when long; one
                        with nothing more to say has its one line in the middle, beside its icon. One quiet mark, when
                        it was logged late or is still to come, sits at the right on the row's middle, in line with the
                        entry's menu. */}
                    <div className="flex min-h-10 min-w-0 flex-1 flex-col justify-center">
                      <p className="line-clamp-2 font-medium break-words">
                        {parts.words}
                        {parts.count ? (
                          <>
                            {"\u00a0"}
                            <span className="font-normal text-muted-foreground">{parts.count}</span>
                          </>
                        ) : null}
                        {parts.where}
                      </p>
                      {detail ? (
                        <p className="truncate text-sm text-muted-foreground">{detail}</p>
                      ) : null}
                    </div>
                    {late ? (
                      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        <ClockIcon aria-hidden="true" className="size-3.5" />
                        <span className="sr-only">{late}</span>
                        <span aria-hidden="true">{lateShort(e.lateByDays)}</span>
                      </span>
                    ) : e.date > boot.today ? (
                      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        <CircleDashedIcon aria-hidden="true" className="size-3.5" />
                        Upcoming
                      </span>
                    ) : null}
                    {may(e) ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Actions for ${title}${forWhom ? `, ${forWhom}` : ""}, ${fullDay(e.date)}`}
                            />
                          }
                        >
                          <MoreHorizontalIcon aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-40">
                          <DropdownMenuItem
                            className="min-h-11 pointer-fine:min-h-8"
                            onClick={() => setEditing(e)}
                          >
                            <PencilIcon aria-hidden="true" />
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="min-h-11 pointer-fine:min-h-8"
                            variant="destructive"
                            onClick={() => void remove(e)}
                          >
                            <TrashIcon aria-hidden="true" />
                            Remove
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </PageSkeleton>

      {dialog ? (
        <LogDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          intent={dialog}
          onLogged={reload}
        />
      ) : null}
      {editing ? (
        <LogDialog
          open
          onOpenChange={(o) => !o && setEditing(null)}
          intent={intentOfEntry(editing)}
          editing={editing}
          onLogged={reload}
        />
      ) : null}
    </div>
  );
}
