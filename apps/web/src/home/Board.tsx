import { type IsoDate, parseDate } from "@alimentation/core";
import type { ReactNode } from "react";

/** One day on the board. */
export interface BoardTile {
  date: IsoDate;
  /** False for a slot of the month before or after: only its number shows, faintly. */
  inMonth: boolean;
  /** How the tile is coloured: the day's meal, a leave, a changed plate or a special, extras on top, nothing cooked. */
  kind: "meal" | "leave" | "swap" | "extra" | "off";
  /** The line at the foot of the tile: the meal, or why there is none. */
  main: string;
  /** What is different about the day, in a few words over the meal: "Curry for Rice", "Extra Chapati". */
  note?: string;
  /** A second line under it, such as the day's price. */
  sub?: string;
  /** A short mark in the lower corner, such as "+2". */
  plus?: string;
  /** It has happened: set, with a lock. */
  frozen: boolean;
  today: boolean;
  /** The day being looked at. */
  picked?: boolean;
  disabled?: boolean;
  /** What a screen reader says for the tile: the whole of it, in words. */
  label: string;
}

function Lock() {
  return (
    <svg className="lock" viewBox="0 0 12 14" width="10" height="12" aria-hidden="true">
      <rect x="1" y="6" width="10" height="8" rx="2" fill="currentColor" />
      <path d="M3.5 6V4a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

/**
 * A month as a board of tiles, one column to each working weekday: the home page's sample month and a member's own
 * month are both this, with their own days and their own words. It draws; what a tap does is the caller's.
 */
export function MonthBoard({
  label,
  title,
  note,
  columns,
  rows,
  daysLabel,
  onPrev,
  onNext,
  canPrev,
  canNext,
  onPick,
  prevLabel = "Previous month",
  nextLabel = "Next month",
  className,
  reveal,
  tools,
  compact = false,
  children,
}: {
  /** The board's name for a screen reader. */
  label: string;
  title: ReactNode;
  /** A line under the title, such as the prices. */
  note?: ReactNode;
  /** The weekday names, one to a column. */
  columns: readonly string[];
  rows: readonly (readonly BoardTile[])[];
  daysLabel: string;
  onPrev: () => void;
  onNext: () => void;
  canPrev: boolean;
  canNext: boolean;
  onPick: (date: IsoDate) => void;
  /** What the arrows say to a screen reader: a month by default. */
  prevLabel?: string;
  nextLabel?: string;
  className?: string;
  /** Controls under the title: a choice of view, a way back to today. */
  tools?: ReactNode;
  /** Only each day's number and colour, for a month on a phone; the words stay for a screen reader. */
  compact?: boolean;
  /** The home page's reveal on scroll, by name. */
  reveal?: string;
  /** What follows the days: a key, a bill. */
  children?: ReactNode;
}) {
  const cols = { gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` };
  return (
    <section
      className={`board${compact ? " board-compact" : ""}${className ? ` ${className}` : ""}`}
      aria-label={label}
      data-reveal={reveal}
      data-ui
    >
      <header className="board-head">
        <div className="board-nav">
          <button
            type="button"
            className="step"
            aria-label={prevLabel}
            disabled={!canPrev}
            onClick={onPrev}
          >
            ‹
          </button>
          <h3>{title}</h3>
          <button
            type="button"
            className="step"
            aria-label={nextLabel}
            disabled={!canNext}
            onClick={onNext}
          >
            ›
          </button>
        </div>
        {note ? <p>{note}</p> : null}
        {tools ? <div className="board-tools">{tools}</div> : null}
      </header>

      <div className="board-cols" style={cols} aria-hidden="true">
        {columns.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>
      <div className="board-days" style={cols} role="group" aria-label={daysLabel}>
        {rows.flatMap((row, r) =>
          row.map((t, c) => {
            if (!t.inMonth)
              return (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: a calendar cell is its place in the grid
                  key={`${r}-${c}`}
                  className="day-out"
                  aria-hidden="true"
                >
                  {parseDate(t.date).d}
                </span>
              );
            return (
              <button
                key={t.date}
                type="button"
                className={`day day-${t.kind} ${t.frozen ? "is-frozen" : "is-open"}${t.today ? " is-today" : ""}${t.picked ? " is-picked" : ""}`}
                aria-label={t.label}
                aria-pressed={t.picked === undefined ? undefined : t.picked}
                disabled={t.disabled}
                onClick={() => onPick(t.date)}
              >
                <span className="d" aria-hidden="true">
                  {parseDate(t.date).d}
                </span>
                {t.note ? (
                  <span className="n" aria-hidden="true">
                    {t.note}
                  </span>
                ) : null}
                <span className="m" aria-hidden="true">
                  {t.main}
                </span>
                {t.sub !== undefined ? (
                  <span className="p" aria-hidden="true">
                    {t.sub}
                  </span>
                ) : null}
                {t.plus ? (
                  <span className="plus" aria-hidden="true">
                    {t.plus}
                  </span>
                ) : null}
                {t.today ? (
                  <span className="tag" aria-hidden="true">
                    Today
                  </span>
                ) : t.frozen ? (
                  <Lock />
                ) : null}
              </button>
            );
          }),
        )}
      </div>
      {children}
    </section>
  );
}
