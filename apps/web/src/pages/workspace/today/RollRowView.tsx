import {
  COOK_RECORDED,
  formatQty,
  type PlateRequest,
  type ResolvedPlate,
} from "@alimentation/core";
import {
  CalendarOffIcon,
  CheckCircle2Icon,
  CheckIcon,
  PlusIcon,
  SparklesIcon,
  UtensilsCrossedIcon,
  XIcon,
} from "lucide-react";
import { PlateSummary } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { itemName, type Words } from "../../../catalogue.ts";
import { requestWords } from "../../../plates.ts";
import { ACTION_WORD, STATE_WORD } from "../../../words.ts";
import { plateDiffers } from "../meals/dayPlate.ts";
import type { RollRow, RollService } from "./roll.ts";

/** What the reader may do to a row: from the role and the kitchen's rule for who records what. */
export interface RowMay {
  skip: boolean;
  plate: boolean;
  extra: boolean;
  join: boolean;
}

/**
 * One person on the roll: their name and whether they eat, the plate as it is served to them (only when it differs
 * from the menu's: the changes they have, a special), their extras and sign-ups, the asks they are waiting on, and
 * the things that can be done at once: skip, change the plate, add an extra, join a special. In select mode the row
 * is a checkbox and acts on nothing by itself.
 */
export function RollRowView({
  row,
  service,
  plate,
  words,
  today,
  may,
  asks,
  canDecide,
  select,
  register,
  onLeave,
  onPlate,
  onExtra,
  onRemoveExtra,
  onJoin,
  onAccept,
  onDecline,
}: {
  row: RollRow;
  service: RollService;
  plate: ResolvedPlate | null;
  words: Words;
  today: string;
  may: RowMay;
  asks: PlateRequest[];
  canDecide: boolean;
  select: { checked: boolean; onChange: (on: boolean) => void } | null;
  register: (el: HTMLElement | null) => void;
  onLeave: (on: boolean) => void;
  onPlate: () => void;
  onExtra: () => void;
  onRemoveExtra: (itemId: string) => void;
  onJoin: (specialId: string, on: boolean) => void;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
}) {
  const { person, state } = row;
  const eating = state === "eating";
  const joined = new Set(row.joins.map((e) => e.specialId));
  const act = !select && !service.kitchenOff;
  return (
    <li className="flex flex-col gap-2 p-3">
      <div className="flex items-center gap-3">
        {select ? (
          <Checkbox
            aria-label={`Select ${person.name}`}
            checked={select.checked}
            onCheckedChange={(c) => select.onChange(c === true)}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{person.name}</p>
        </div>
        <div ref={register} className="flex shrink-0 items-center gap-2">
          {act && may.skip ? (
            <ToggleGroup
              variant="outline"
              aria-label={person.name}
              value={[state]}
              onValueChange={(v: string[]) => {
                const next = v[0];
                if (next && next !== state) onLeave(next === "leave");
              }}
            >
              <ToggleGroupItem value="eating">{STATE_WORD.eating}</ToggleGroupItem>
              <ToggleGroupItem value="leave">{ACTION_WORD.Leave}</ToggleGroupItem>
            </ToggleGroup>
          ) : state === "leave" ? (
            <Badge variant="outline">
              <CalendarOffIcon aria-hidden="true" data-icon="inline-start" />
              {STATE_WORD.skipping}
            </Badge>
          ) : state === "off" ? (
            <Badge variant="outline">{STATE_WORD.off}</Badge>
          ) : (
            <Badge variant="secondary">
              <CheckCircle2Icon aria-hidden="true" data-icon="inline-start" />
              Eating
            </Badge>
          )}
        </div>
      </div>

      {eating && plate && plateDiffers(plate) ? (
        <div className="flex flex-col gap-1">
          {plate.special ? (
            <p className="text-sm text-muted-foreground">
              Having {itemName(words, plate.special.mealId)} instead of{" "}
              {itemName(words, plate.menuMealId)}
            </p>
          ) : null}
          <PlateSummary words={words} plate={plate} />
        </div>
      ) : null}

      {row.extras.length > 0 || joined.size > 0 ? (
        <ul
          className="flex flex-wrap gap-1.5"
          aria-label={`Extras and sign-ups for ${person.name}`}
        >
          {row.extras.map((x) => (
            <li key={x.itemId} className="flex items-center gap-1.5">
              {act && may.extra && eating ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-label={`Take off ${formatQty(x.qty)} ${itemName(words, x.itemId)} for ${person.name}`}
                  onClick={() => onRemoveExtra(x.itemId)}
                >
                  {formatQty(x.qty)} {itemName(words, x.itemId)}
                  <XIcon aria-hidden="true" data-icon="inline-end" />
                </Button>
              ) : (
                <Badge variant="secondary">
                  {formatQty(x.qty)} {itemName(words, x.itemId)}
                </Badge>
              )}
              {x.byCook ? <Badge variant="outline">{COOK_RECORDED}</Badge> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {asks.map((r) => (
        <div
          key={r.id}
          className="flex items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-sm"
        >
          <span className="min-w-0">
            <span className="font-medium">Asked: </span>
            {requestWords(words, r, today)}
          </span>
          {canDecide && !select ? (
            <span className="flex shrink-0 gap-1">
              <Button
                type="button"
                size="icon-sm"
                variant="outline"
                aria-label={`Accept ${person.name}'s ask`}
                onClick={() => onAccept(r.id)}
              >
                <CheckIcon aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Decline ${person.name}'s ask`}
                onClick={() => onDecline(r.id)}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </span>
          ) : null}
        </div>
      ))}

      {act && eating && (may.plate || may.extra || (may.join && service.optIns.length > 0)) ? (
        <div className="flex flex-wrap items-center gap-2">
          {may.plate ? (
            <Button
              type="button"
              variant="outline"
              aria-label={`Change ${person.name}'s plate`}
              onClick={onPlate}
            >
              <UtensilsCrossedIcon aria-hidden="true" data-icon="inline-start" />
              Plate
            </Button>
          ) : null}
          {may.extra ? (
            <Button
              type="button"
              variant="outline"
              aria-label={`Add an extra for ${person.name}`}
              onClick={onExtra}
            >
              <PlusIcon aria-hidden="true" data-icon="inline-start" />
              Extra
            </Button>
          ) : null}
          {may.join
            ? service.optIns.map((sp) => {
                const on = joined.has(sp.id);
                const meal = itemName(words, sp.mealId);
                return (
                  <Button
                    key={sp.id}
                    type="button"
                    variant={on ? "secondary" : "outline"}
                    aria-pressed={on}
                    aria-label={`${on ? "Take" : "Sign up"} ${person.name} ${on ? "off" : "for"} ${meal}`}
                    onClick={() => onJoin(sp.id, !on)}
                  >
                    <SparklesIcon aria-hidden="true" data-icon="inline-start" />
                    {on ? `Joined ${meal}` : `Join ${meal}`}
                  </Button>
                );
              })
            : null}
        </div>
      ) : null}
    </li>
  );
}
