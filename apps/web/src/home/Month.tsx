import {
  addMonths,
  DEFAULT_LOCALE,
  formatMoney,
  formatQty,
  monthOf,
  must,
  parseDate,
  weekdayOf,
} from "@alimentation/core";
import { useMemo, useState } from "react";
import { type BoardTile, MonthBoard } from "./Board.tsx";
import {
  addOnWords,
  board,
  dayLabel,
  EXTRAS,
  isFrozen,
  itemLabel,
  type Marks,
  monthLabel,
  nextMark,
  SAMPLE_PERSON,
  samplePrice,
  startingMarks,
  todayIso,
  WEEKDAY_NAMES,
  weeks,
} from "./month.ts";
import { Lines } from "./motion.tsx";

// The sample kitchen is made up and keeps its books in rupees, whatever region the visitor is in.
const rupee = (p: number) => formatMoney(p, DEFAULT_LOCALE);
const monthName = (label: string) => label.split(" ")[0];

/**
 * The live thing on the page: one person’s month at a mess, on the real billing rules, against the
 * visitor’s own calendar. Every working day starts as the day’s meal. Days up to today have happened
 * and are gone by; a tap on a day still to come steps it through skipped, swapped curry and extra
 * rotis, and the bill follows.
 */
export function Month({ now }: { now?: Date }) {
  const today = useMemo(() => todayIso(now), [now]);
  const [offset, setOffset] = useState(0);
  const [marks, setMarks] = useState<Marks>(() => startingMarks(today));
  const month = addMonths(monthOf(today), offset);
  const { days, statement: s } = useMemo(() => board(marks, today, month), [marks, today, month]);
  const name = monthName(monthLabel(month));
  const done = s.basis === "Actual";
  const todayDate = parseDate(today);

  return (
    <div className="try hwrap">
      <div className="try-copy">
        <Lines lines={["Try a month", "at the mess"]} id="try-title" />
        <p className="statement" data-reveal>
          Everyone gets the day’s meal unless they say otherwise. Days gone by are locked; tap a day
          to come to change it.
        </p>
        <p className="muted text-sm text-muted-foreground" data-reveal>
          A made-up kitchen with made-up prices, run on the same rules as the real thing, on today’s
          real calendar. Payments work like this too: you say you paid, the cook confirms, and from
          then on it cannot be changed.
        </p>
      </div>

      <MonthBoard
        className="board-scope"
        label={`${SAMPLE_PERSON.name}’s month at a sample mess`}
        title={`${SAMPLE_PERSON.name}, ${monthLabel(month)}`}
        note={`Veg ${rupee(samplePrice("veg"))} · Non-veg ${rupee(samplePrice("nonveg"))} · Extra roti ${rupee(samplePrice("roti"))}`}
        columns={["Mon", "Tue", "Wed", "Thu", "Fri"]}
        daysLabel="Working days, Monday to Friday"
        canPrev={offset > -1}
        canNext={offset < 1}
        onPrev={() => setOffset((o) => o - 1)}
        onNext={() => setOffset((o) => o + 1)}
        onPick={(date) => setMarks((m) => ({ ...m, [date]: nextMark(m[date]) }))}
        rows={weeks(month).map((row) =>
          row.map((date): BoardTile => {
            if (monthOf(date) !== month)
              return {
                date,
                inMonth: false,
                kind: "meal",
                main: "",
                frozen: true,
                today: false,
                label: "",
              };
            const day = must(days.get(date));
            const mark = marks[date] ?? "meal";
            const frozen = isFrozen(date, today);
            const isToday = date === today;
            const meal = itemLabel(day.mealId) === "Veg" ? "Veg" : "Non Veg";
            const what =
              mark === "leave"
                ? `Skipped, no meal, ${rupee(0)}`
                : `${meal}, ${rupee(day.rowTotal)}${
                    mark === "swap"
                      ? ", curry swapped"
                      : mark === "extra"
                        ? `, with ${EXTRAS} extra rotis`
                        : ""
                  }`;
            const state = frozen
              ? `${isToday ? "today, " : ""}gone by`
              : "to come. Press to change";
            return {
              date,
              inMonth: true,
              kind: mark === "meal" ? "meal" : mark,
              main: mark === "leave" ? "Skipped" : meal,
              sub: mark === "leave" ? "–" : `${frozen ? "" : "~"}${rupee(day.rowTotal)}`,
              ...(mark === "extra"
                ? { note: addOnWords([{ name: "Roti", qty: String(EXTRAS) }]) }
                : {}),
              ...(mark === "swap" ? { note: "Curry swapped" } : {}),
              frozen,
              today: isToday,
              disabled: frozen,
              label: `${dayLabel(date)}: ${what}, ${state}.`,
            };
          }),
        )}
        reveal="board"
      >
        <ul className="board-key" aria-hidden="true">
          <li>
            <i className="k-today" /> Today
          </li>
          <li>
            <i className="k-frozen" /> Gone by
          </li>
          <li>
            <i className="k-open" /> To come
          </li>
          <li>
            <i className="k-leave" /> Skipped
          </li>
          <li>
            <i className="k-swap" /> Curry swapped
          </li>
          <li>
            <i className="k-extra" /> {EXTRAS} extra rotis
          </li>
        </ul>
        <p className="board-today">
          Today is {WEEKDAY_NAMES[weekdayOf(today)]} {todayDate.d}{" "}
          {monthName(monthLabel(monthOf(today)))}.
        </p>

        <footer className="board-bill" aria-live="polite">
          <dl>
            <div>
              <dt>{s.counts.meals} meals</dt>
              <dd>{rupee(s.mealsAmount)}</dd>
            </div>
            <div>
              <dt>{formatQty(s.counts.addOns.roti ?? 0)} extra rotis</dt>
              <dd>{rupee(s.addOnAmount)}</dd>
            </div>
            <div>
              <dt>Month’s extras, for papad, salad and the like</dt>
              <dd>{rupee(s.feeAmount)}</dd>
            </div>
          </dl>
          {!done && s.actualToDate > 0 ? (
            <p className="sofar">
              <span>Gone by so far</span>
              <b>{rupee(s.actualToDate)}</b>
            </p>
          ) : null}
          <p className="total">
            <span>
              {SAMPLE_PERSON.name}’s bill for {name}
              {done ? "" : ", expected"}
            </span>
            <b key={s.liveTotal}>{rupee(s.liveTotal)}</b>
          </p>
          <button
            type="button"
            className="again"
            onClick={() =>
              setMarks((m) =>
                Object.fromEntries(Object.entries(m).filter(([date]) => isFrozen(date, today))),
              )
            }
          >
            Clear the changes still to come
          </button>
        </footer>
      </MonthBoard>
    </div>
  );
}
