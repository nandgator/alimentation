import {
  COOK_RECORDED,
  formatQty,
  type PlateRequest,
  type ResolvedPlate,
} from "@alimentation/core";
import {
  CheckIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SparklesIcon,
  UtensilsCrossedIcon,
  XIcon,
} from "lucide-react";
import { PlateSummary, StatusBadge } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { itemName, specialName, specialWhat, type Words } from "../../../catalogue.ts";
import { editableLines, requestWords } from "../../../plates.ts";
import { ACTION_WORD, STATE_WORD } from "../../../words.ts";
import { plateDiffers } from "../meals/dayPlate.ts";
import type { RollRow, RollService } from "./roll.ts";

/** Plate and Extra: a square icon button below a 36rem column (44px, 36px under a mouse), a worded one above it. */
const TOOL = "@max-xl:w-11 @max-xl:gap-0 @max-xl:p-0! pointer-fine:@max-xl:w-9";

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
 * is a checkbox, the whole row its target, and acts on nothing by itself.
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
  // Plate only where the plate has a dish that can be changed: a plate with none is not offered, so as not to open
  // a dialog that says it cannot.
  const mayPlate = may.plate && plate !== null && editableLines(plate).length > 0;
  const tools = act && eating && (mayPlate || may.extra);
  const joins = act && eating && may.join ? service.optIns : [];
  const note = eating && plate && plateDiffers(plate) ? plate : null;
  const details =
    note !== null ||
    row.extras.length > 0 ||
    joined.size > 0 ||
    asks.length > 0 ||
    joins.length > 0;
  return (
    // design: one line a person: the name, then Plate and Extra, then Eating or Skip; a second line only for what
    // differs (the plate, extras, asks, sign-ups). From a 36rem column that second line sits under the name.
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-2.5 @xl:py-2">
      {select ? (
        // In select mode the whole row ticks the person: the box's own ::after, placed against the row rather
        // than the box, covers it, so the name and the space around the 16px box are its target.
        <div className="flex min-h-11 min-w-0 items-center gap-3 pointer-fine:min-h-9">
          <Checkbox
            className="static cursor-pointer after:inset-0"
            aria-label={`Select ${person.name}`}
            checked={select.checked}
            onCheckedChange={(c) => select.onChange(c === true)}
          />
          <span className="truncate font-medium">{person.name}</span>
        </div>
      ) : (
        // design: as tall as a control, so a row is the same height in select mode, with buttons or with a badge only
        <p
          className="flex min-h-11 min-w-0 items-center font-medium pointer-fine:min-h-9"
          title={person.name}
        >
          <span className="truncate">{person.name}</span>
        </p>
      )}
      <div
        ref={register}
        className={cn("flex shrink-0 items-center gap-2", details && "@xl:row-span-2")}
      >
        {tools ? (
          // design: icons beside the toggle on a phone, words from a 36rem column; the name keeps the rest
          <div className="hidden items-center gap-2 @[22rem]:flex">
            {mayPlate ? (
              <Button
                type="button"
                variant="outline"
                aria-label={`Change ${person.name}'s plate`}
                onClick={onPlate}
                icon={<UtensilsCrossedIcon />}
                className={TOOL}
              >
                <span className="sr-only @xl:not-sr-only">Plate</span>
              </Button>
            ) : null}
            {may.extra ? (
              <Button
                type="button"
                variant="outline"
                aria-label={`Add an extra for ${person.name}`}
                onClick={onExtra}
                icon={<PlusIcon />}
                className={TOOL}
              >
                <span className="sr-only @xl:not-sr-only">Extra</span>
              </Button>
            ) : null}
          </div>
        ) : null}
        {act && may.skip ? (
          // design: Eating and Skip are one joined control, as a two-way choice is elsewhere, so the name keeps the room
          <ToggleGroup
            variant="outline"
            spacing={0}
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
        ) : (
          // A state the reader may not change is a status, drawn as every status is: an icon and a word.
          <StatusBadge
            status={state === "leave" ? "skipping" : state === "off" ? "kitchenOff" : "eating"}
            label={
              state === "leave"
                ? STATE_WORD.skipping
                : state === "off"
                  ? STATE_WORD.off
                  : STATE_WORD.eating
            }
          />
        )}
        {tools ? (
          // The narrowest phones (a column under 22rem) have no room for the icons as well: they go in a menu.
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`More for ${person.name}`}
                  className="@[22rem]:hidden"
                />
              }
            >
              <MoreHorizontalIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {mayPlate ? (
                <DropdownMenuItem onClick={onPlate}>
                  <UtensilsCrossedIcon aria-hidden="true" />
                  Change the plate
                </DropdownMenuItem>
              ) : null}
              {may.extra ? (
                <DropdownMenuItem onClick={onExtra}>
                  <PlusIcon aria-hidden="true" />
                  Add an extra
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {details ? (
        <div className="col-span-2 flex min-w-0 flex-col gap-2 @xl:col-span-1">
          {note ? (
            <div className="flex flex-col gap-1">
              {note.special ? (
                <p className="text-sm text-muted-foreground">
                  Having {specialName(words, note.special)} instead of{" "}
                  {itemName(words, note.menuMealId)}
                </p>
              ) : null}
              <PlateSummary words={words} plate={note} />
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
                    icon={<CheckIcon />}
                  ></Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Decline ${person.name}'s ask`}
                    onClick={() => onDecline(r.id)}
                    icon={<XIcon />}
                  ></Button>
                </span>
              ) : null}
            </div>
          ))}

          {joins.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {joins.map((sp) => {
                const on = joined.has(sp.id);
                const meal = specialWhat(words, sp);
                return (
                  <Button
                    key={sp.id}
                    type="button"
                    variant={on ? "secondary" : "outline"}
                    aria-pressed={on}
                    aria-label={`${on ? "Take" : "Sign up"} ${person.name} ${on ? "off" : "for"} ${meal}`}
                    onClick={() => onJoin(sp.id, !on)}
                    icon={<SparklesIcon />}
                  >
                    {on ? `Joined ${meal}` : `Join ${meal}`}
                  </Button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
