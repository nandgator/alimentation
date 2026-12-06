import type { StandingChange } from "@alimentation/core";
import { RepeatIcon } from "lucide-react";
import { useMemo } from "react";
import { api } from "@/api";
import { ConfirmAction, EmptyState, PlateSummary, toast } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { date } from "@/format";
import { plateChangeWords, serviceName, severalServices } from "../../../catalogue.ts";
import { PLATE_ROUTES } from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";
import { useChoiceData } from "../meals/choiceData.ts";
import { platesOf } from "../meals/dayPlate.ts";
import { type Member, regularChanges } from "./model.ts";

/** The words of one regular change: "Curry for Egg curry, from 1 Dec until 31 Dec". */
export function regularWords(
  w: Parameters<typeof plateChangeWords>[0],
  s: StandingChange,
  today: string,
): string {
  const what = plateChangeWords(w, { itemId: s.dishId, swapTo: s.swapTo, qty: s.qty });
  const where =
    s.serviceId !== null && severalServices(w, today) ? ` · ${serviceName(w, s.serviceId)}` : "";
  const span = s.from > today ? `from ${date(s.from)}` : "every day";
  return `${what}${where}, ${span}${s.to ? ` until ${date(s.to)}` : ""}`;
}

/**
 * What a person has today before anyone changed their day: the plate of each service they take, with their regular
 * changes on it. Empty when they take nothing today.
 */
export function UsualPlate({ member }: { member: Member }) {
  const ws = useWorkspace();
  const today = ws.boot.today;
  const row = member.rows.find((r) => r.role === "consumer");
  const src = useChoiceData(today, today, row !== undefined);
  const plates = useMemo(() => {
    if (!row || !src.data) return null;
    // With no entries for the day, only the menu and the regular changes are left on the plate.
    return platesOf({ ...src.data, log: [] }, row, today);
  }, [row, src.data, today]);
  if (!row) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Usual plate</CardTitle>
        <CardDescription>
          What {member.main.name} has on an ordinary day: the menu, with their regular changes.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {plates === null ? (
          <p className="text-sm text-muted-foreground">
            {src.menus.error ? "That did not load." : "Loading…"}
          </p>
        ) : plates.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing is served to them today.</p>
        ) : (
          plates.map((p) => (
            <div key={p.serviceId} className="flex flex-col gap-1">
              {severalServices(ws.boot, today) ? (
                <p className="text-sm font-medium">{serviceName(ws.boot, p.serviceId)}</p>
              ) : null}
              <PlateSummary words={ws.boot} plate={p.plate} />
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

function Row({ s, state }: { s: StandingChange; state: "current" | "upcoming" | "ended" }) {
  const ws = useWorkspace();
  const today = ws.boot.today;
  const begun = s.from <= today;
  const staff = ws.role !== "consumer";
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    }
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b py-2 last:border-b-0">
      <span className="min-w-0 text-sm">
        {regularWords(ws.boot, s, today)}
        {s.requestId ? (
          <Badge variant="outline" className="ml-2">
            From an ask
          </Badge>
        ) : null}
      </span>
      {state !== "ended" && staff ? (
        <ConfirmAction
          level="confirm"
          trigger={
            <Button type="button" size="sm" variant="outline" disabled={!ws.writable}>
              {begun ? "End" : "Remove"}
            </Button>
          }
          title={begun ? "End this regular change?" : "Remove this regular change?"}
          description={
            begun
              ? "It stops after today. What was eaten before stays as it was."
              : "It has not begun, so it is taken away."
          }
          confirmLabel={begun ? "End" : "Remove"}
          onConfirm={() =>
            act(
              () =>
                begun
                  ? api.patch(`${ws.api}${PLATE_ROUTES.standingOne(s.id)}`, { to: today })
                  : api.del(`${ws.api}${PLATE_ROUTES.standingOne(s.id)}`),
              begun ? "The regular change is ended." : "The regular change is removed.",
            )
          }
        />
      ) : null}
    </li>
  );
}

/** A person's regular changes: in force, coming and ended, so what a day's plate holds can be explained. */
export function RegularChangesCard({ member }: { member: Member }) {
  const ws = useWorkspace();
  const piles = useMemo(
    () =>
      regularChanges(
        ws.boot.standing,
        member.rows.map((r) => r.id),
        ws.boot.today,
      ),
    [ws.boot.standing, ws.boot.today, member],
  );
  const empty = piles.current.length + piles.upcoming.length + piles.ended.length === 0;
  const groups: [string, StandingChange[], "current" | "upcoming" | "ended"][] = [
    ["In force", piles.current, "current"],
    ["Coming", piles.upcoming, "upcoming"],
    ["Ended", piles.ended, "ended"],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Regular changes</CardTitle>
        <CardDescription>
          A swap or portion that holds every day, set once instead of day by day.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {empty ? (
          <EmptyState
            icon={RepeatIcon}
            title="No regular changes"
            description="They appear here once the person, or the kitchen for them, sets one."
          />
        ) : (
          groups
            .filter(([, list]) => list.length > 0)
            .map(([label, list, state]) => (
              <div key={state} className="flex flex-col">
                <p className="text-sm font-medium">{label}</p>
                <ul>
                  {list.map((s) => (
                    <Row key={s.id} s={s} state={state} />
                  ))}
                </ul>
              </div>
            ))
        )}
      </CardContent>
    </Card>
  );
}
