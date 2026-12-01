import {
  addDays,
  addMonths,
  type IsoDate,
  type LogEntryDto,
  monthStart,
  weekdayOf,
} from "@alimentation/core";
import { useEffect, useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { menuIn } from "../../../catalogue.ts";
import { unservedReason } from "../../../logForm.ts";
import { useWorkspace } from "../context.tsx";
import { useChoiceData } from "./choiceData.ts";
import { DayChoice } from "./DayChoice.tsx";
import { nextWorkingDay } from "./dates.ts";
import { PlateDialog } from "./PlateDialog.tsx";

/**
 * Change a plate from anywhere that has no person and day yet (the Today menu, the Meals page, an entry being
 * edited): it asks who (staff) and which day, then is the plate sheet. The sheet and its rules are `PlateDialog`'s,
 * so a plate is changed one way wherever it starts.
 */
export function ChangePlateDialog({
  open,
  onOpenChange,
  defaults,
  editing,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults?: { personId?: string; date?: string; serviceIds?: string[] } | undefined;
  /** A Plate entry being looked at again: its person, day and meal are the start. */
  editing?: LogEntryDto | undefined;
  onChanged: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const today = boot.today as IsoDate;
  const mayPick = ws.role !== "consumer";
  const consumers = useMemo(
    () => boot.people.filter((p) => p.role === "consumer" && p.status === "ACTIVE"),
    [boot.people],
  );
  const first = nextWorkingDay(
    ws.role === "consumer" ? addDays(today, 1) : today,
    boot.policy.workingDays,
  );
  const [personId, setPersonId] = useState(
    editing?.personId ?? defaults?.personId ?? (mayPick ? "" : boot.me.personId),
  );
  const [date, setDate] = useState<IsoDate>((editing?.date ?? defaults?.date ?? first) as IsoDate);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh start each time it opens
  useEffect(() => {
    if (!open) return;
    setPersonId(editing?.personId ?? defaults?.personId ?? (mayPick ? "" : boot.me.personId));
    setDate((editing?.date ?? defaults?.date ?? first) as IsoDate);
  }, [open]);

  const src = useChoiceData(date, date, open);
  const person = boot.people.find((p) => p.id === (mayPick ? personId : boot.me.personId)) ?? null;
  const serviceIds = useMemo(() => boot.services.map((s) => s.id), [boot.services]);
  const closedReason = (iso: IsoDate) =>
    src.known
      ? unservedReason(weekdayOf(iso), boot.policy.workingDays, menuIn(src.known, iso), serviceIds)
      : null;

  const header = (
    <>
      {mayPick ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="plate-person">Who is it for?</Label>
          <NativeSelect
            id="plate-person"
            value={personId}
            onChange={(e) => setPersonId(e.target.value)}
            className="w-full"
          >
            <NativeSelectOption value="">Choose a person</NativeSelectOption>
            {consumers.map((c) => (
              <NativeSelectOption key={c.id} value={c.id}>
                {c.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <Label htmlFor="plate-day">Which day?</Label>
        <DayChoice
          id="plate-day"
          value={date}
          onChange={setDate}
          today={today}
          min={monthStart(addMonths(boot.currentMonth, -1))}
          max={addDays(today, 120)}
          closedReason={closedReason}
        />
      </div>
    </>
  );

  return (
    <PlateDialog
      open={open}
      onOpenChange={onOpenChange}
      data={src.data}
      person={person}
      date={date}
      {...(editing?.serviceId
        ? { serviceId: editing.serviceId }
        : defaults?.serviceIds?.[0]
          ? { serviceId: defaults.serviceIds[0] }
          : {})}
      header={header}
      onChanged={onChanged}
    />
  );
}
