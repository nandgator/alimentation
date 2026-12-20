import { Combobox } from "@base-ui/react/combobox";
import { CheckIcon, ChevronDownIcon, PlusIcon, RotateCcwIcon, XIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";

/** One thing to pick. `detail` is a little grey text beside the name (a unit, a price). */
export interface ComboOption {
  value: string;
  label: string;
  detail?: string;
}

/** A row of the list: an option, "Create 'Biryani'", or "Bring back Roti". */
export type ComboRow =
  | { kind: "option"; value: string; label: string; detail?: string }
  | { kind: "create"; value: string; label: string; name: string }
  | { kind: "restore"; value: string; label: string; id: string };

const CREATE = "create:";
const RESTORE = "restore:";

const squash = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * The rows for what has been typed: the options that contain it, then one extra row. A name no item has gets
 * "Create 'name'"; a name a retired item has gets "Bring back name" instead (never a second item of the same name).
 * Nothing typed shows every option and no extra row. Pure, so it is tested without a browser.
 */
export function comboRows(
  options: readonly ComboOption[],
  query: string,
  opts: { canCreate: boolean; archived?: readonly ComboOption[]; createVerb?: string } = {
    canCreate: false,
  },
): ComboRow[] {
  const q = squash(query);
  const rows: ComboRow[] = options
    .filter((o) => q === "" || squash(o.label).includes(q))
    .map((o) => ({ kind: "option", value: o.value, label: o.label, detail: o.detail }));
  if (q === "" || !opts.canCreate) return rows;
  if (options.some((o) => squash(o.label) === q)) return rows;
  const old = opts.archived?.find((o) => squash(o.label) === q);
  if (old)
    rows.push({ kind: "restore", value: RESTORE + old.value, label: old.label, id: old.value });
  else {
    const name = query.trim().replace(/\s+/g, " ");
    rows.push({
      kind: "create",
      value: CREATE + name,
      label: `${opts.createVerb ?? "Create"} “${name}”`,
      name,
    });
  }
  return rows;
}

interface CommonProps {
  options: readonly ComboOption[];
  /** Retired items: typing one's name offers to bring it back instead of making a second. */
  archived?: readonly ComboOption[];
  /** Makes the thing a typed name asks for and returns the id (or "new:" ref) to select. Absent: nothing can be created. */
  onCreate?: (name: string) => string;
  /** Brings a retired item back and returns the id to select. */
  onRestore?: (id: string) => string;
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  className?: string;
}

const popupClass =
  "relative isolate z-50 max-h-(--available-height) w-(--anchor-width) min-w-36 origin-(--transform-origin) overflow-y-auto overscroll-contain rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";
const itemClass =
  "relative flex min-h-11 pointer-fine:min-h-8 w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50";
const fieldClass =
  "flex min-h-11 pointer-fine:min-h-9 w-full min-w-0 flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base md:text-sm transition-colors outline-none focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20 has-disabled:opacity-50 dark:bg-input/30";
const inputClass =
  "min-w-24 flex-1 bg-transparent py-1 outline-none placeholder:text-muted-foreground";

function Rows({ rows, emptyText }: { rows: ComboRow[]; emptyText: string }) {
  const byValue = new Map(rows.map((r) => [r.value, r]));
  return (
    <>
      {rows.length === 0 ? (
        <div className="px-2 py-3 text-sm text-muted-foreground">{emptyText}</div>
      ) : null}
      <Combobox.List>
        {(value: string) => {
          const row = byValue.get(value);
          if (!row) return null;
          return (
            <Combobox.Item
              key={value}
              value={value}
              aria-label={row.kind === "option" ? row.label : undefined}
              className={itemClass}
            >
              {row.kind === "create" ? (
                <PlusIcon className="size-4 shrink-0" aria-hidden="true" />
              ) : row.kind === "restore" ? (
                <RotateCcwIcon className="size-4 shrink-0" aria-hidden="true" />
              ) : null}
              <span className="flex-1 truncate">
                {row.kind === "restore" ? `Bring back ${row.label}` : row.label}
              </span>
              {row.kind === "option" && row.detail ? (
                <span className="text-xs text-muted-foreground">{row.detail}</span>
              ) : null}
              {row.kind === "option" ? (
                <Combobox.ItemIndicator className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
                  <CheckIcon className="size-4" aria-hidden="true" />
                </Combobox.ItemIndicator>
              ) : null}
            </Combobox.Item>
          );
        }}
      </Combobox.List>
    </>
  );
}

function useRows(p: CommonProps) {
  const [query, setQuery] = useState("");
  const rows = useMemo(
    () =>
      comboRows(p.options, query, {
        canCreate: p.onCreate !== undefined,
        archived: p.archived,
      }),
    [p.options, p.archived, p.onCreate, query],
  );
  /** Turns a chosen row into the id it stands for: a created or restored one first makes the thing. */
  const resolve = (value: string): string => {
    if (value.startsWith(CREATE) && p.onCreate) return p.onCreate(value.slice(CREATE.length));
    if (value.startsWith(RESTORE) && p.onRestore) return p.onRestore(value.slice(RESTORE.length));
    return value;
  };
  return { rows, resolve, setQuery };
}

/**
 * A type-to-filter list of things with a last row "Create 'Biryani'" (or "Bring back Roti" when a retired one
 * has that name). Choosing "Create" calls `onCreate(name)`, which returns a client ref the parent shows an
 * `InlineCreate` for; the list opens as a popup in place, never a second sheet.
 */
export function CreatableCombobox({
  value,
  onValueChange,
  ...p
}: CommonProps & { value: string | null; onValueChange: (id: string | null) => void }) {
  const { rows, resolve, setQuery } = useRows(p);
  const labelOf = (v: string | null) =>
    p.options.find((o) => o.value === v)?.label ??
    p.archived?.find((o) => o.value === v)?.label ??
    "";
  return (
    <Combobox.Root
      items={rows.map((r) => r.value)}
      filter={null}
      value={value}
      itemToStringLabel={(v: string) => labelOf(v)}
      onValueChange={(v: string | null) => onValueChange(v === null ? null : resolve(v))}
      onInputValueChange={(text, details) =>
        setQuery(details.reason === "input-change" ? text : "")
      }
      disabled={p.disabled}
      autoHighlight
    >
      <div className={cn(fieldClass, p.className)}>
        <Combobox.Input
          id={p.id}
          aria-label={p["aria-label"]}
          aria-invalid={p["aria-invalid"]}
          placeholder={p.placeholder}
          className={inputClass}
        />
        <Combobox.Trigger aria-label="Show the list" className="text-muted-foreground">
          <ChevronDownIcon className="size-4" aria-hidden="true" />
        </Combobox.Trigger>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="isolate z-50">
          <Combobox.Popup className={popupClass}>
            <Rows rows={rows} emptyText={p.emptyText ?? "Nothing matches."} />
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

/** The same with several chosen, each a chip with a remove button: the swaps a dish can have. */
export function CreatableMultiCombobox({
  values,
  onValuesChange,
  ...p
}: CommonProps & { values: string[]; onValuesChange: (ids: string[]) => void }) {
  const { rows, resolve, setQuery } = useRows(p);
  const labelOf = (v: string) =>
    p.options.find((o) => o.value === v)?.label ??
    p.archived?.find((o) => o.value === v)?.label ??
    v;
  return (
    <Combobox.Root
      items={rows.map((r) => r.value)}
      filter={null}
      multiple
      value={values}
      itemToStringLabel={(v: string) => labelOf(v)}
      onValueChange={(next: string[]) => onValuesChange(next.map(resolve))}
      onInputValueChange={(text, details) =>
        setQuery(details.reason === "input-change" ? text : "")
      }
      disabled={p.disabled}
      autoHighlight
    >
      <Combobox.Chips className={cn(fieldClass, p.className)}>
        {values.map((v) => (
          <Combobox.Chip
            key={v}
            aria-label={labelOf(v)}
            className="flex items-center gap-1 rounded-md bg-secondary py-0.5 pr-0.5 pl-2 text-sm text-secondary-foreground"
          >
            {labelOf(v)}
            <Combobox.ChipRemove
              aria-label={`Remove ${labelOf(v)}`}
              // Under a finger the 24px button takes a 44px press (P-MENU-01).
              className="touch-target flex size-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3.5" aria-hidden="true" />
            </Combobox.ChipRemove>
          </Combobox.Chip>
        ))}
        <Combobox.Input
          id={p.id}
          aria-label={p["aria-label"]}
          aria-invalid={p["aria-invalid"]}
          placeholder={values.length === 0 ? p.placeholder : undefined}
          className={inputClass}
        />
      </Combobox.Chips>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="isolate z-50">
          <Combobox.Popup className={popupClass}>
            <Rows rows={rows} emptyText={p.emptyText ?? "Nothing matches."} />
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
