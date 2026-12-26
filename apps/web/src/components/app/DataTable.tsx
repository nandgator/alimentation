import type { PaginationState, RowData, SortingState } from "@tanstack/react-table";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type LegacyColumnDef,
  type LegacyRow,
  useLegacyTable,
} from "@tanstack/react-table/legacy";
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MoreHorizontalIcon,
  SearchIcon,
} from "lucide-react";
import {
  Children,
  cloneElement,
  Fragment,
  isValidElement,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useIsNarrow } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { EmptyState } from "./EmptyState";
import { TableSkeleton } from "./skeletons";

export interface DataColumn<T> {
  id: string;
  /** The column heading, and what the sort button is called. */
  header: string;
  /** What a cell shows. */
  cell: (row: T) => ReactNode;
  /** Makes the column sortable by this value. Numbers sort as numbers, text without regard to case. */
  sort?: (row: T) => string | number | null | undefined;
  /** Text matched by the search box. Columns without it are not searched. */
  search?: (row: T) => string | null | undefined;
  /** Makes the column a faceted filter: the distinct values of this function become a menu of choices. */
  facet?: {
    label: string;
    value: (row: T) => string | null | undefined;
    /** What the "everything" choice says ("All methods"); by default "All" and the plural of the label. */
    all?: string;
  };
  /** Amounts, counts and dates are `end` (right-aligned, tabular). */
  align?: "start" | "end";
  /** Hide the column below this width. Phones show the `mobile` list instead of columns. */
  className?: string;
}

/**
 * How one row looks as an item on a phone, where the table becomes a list (DAT-14): the title with the figure at the
 * end of its line, then the description with the badge at the end of its line, and the row's menu at the top right.
 * The figure and the badge take only their own width, so the title and the description keep the rest of the row.
 */
export interface MobileRow<T> {
  title: (row: T) => ReactNode;
  description?: (row: T) => ReactNode;
  /** The row's number, at the end of the title's line: an amount, a count. */
  figure?: (row: T) => ReactNode;
  /** The row's state, at the end of the description's line: a StatusBadge. */
  badge?: (row: T) => ReactNode;
  /** A button of the row's own, beside its menu (Approve, Confirm). Not for text: it takes a column of its own. */
  trailing?: (row: T) => ReactNode;
}

export interface DataTableProps<T extends RowData> {
  data: T[];
  columns: DataColumn<T>[];
  getRowId: (row: T) => string;
  /** What the table is, for assistive technology ("People"). */
  caption: string;
  mobile: MobileRow<T>;
  /** Shows a skeleton instead of rows. */
  loading?: boolean;
  /** Shown when there are no rows at all (not when a search finds none). */
  empty?: ReactNode;
  /** A search box over the columns that have `search`. Default true. */
  searchable?: boolean;
  searchLabel?: string;
  pageSize?: number;
  /** Items for the row's actions menu (DropdownMenuItem …). The menu is the last column, headed "Actions" for screen readers only. */
  rowActions?: (row: T) => ReactNode;
  /** Names a row for its actions button ("Actions for Janvi"). */
  rowLabel?: (row: T) => string;
  /** Opens a row. On a phone the whole item takes the press (its title is the button); on desktop the whole row also takes a click, so keep a real link or button in the first cell for the keyboard. */
  onRowClick?: (row: T) => void;
  /** What a row is, for the count under the table: "4 people". Default "item". */
  noun?: { one: string; other: string };
  /** Leave the count out, for a page that prints its own. */
  hideCount?: boolean;
  /** Extra controls beside the search box (a MonthPicker, an Add button). */
  toolbar?: ReactNode;
  /** Draw a sticky first column when the table scrolls sideways. Default true. */
  stickyFirst?: boolean;
  /** Initial sort: a column id, descending or not. */
  initialSort?: { id: string; desc?: boolean };
}

/**
 * A pinned cell's hover and open-menu tint: the row's own see-through muted laid over the page, made solid so the cells
 * scrolling under it stay hidden.
 */
const ROW_TINT =
  "group-hover/row:bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))] group-has-aria-expanded/row:bg-[color-mix(in_oklab,var(--muted)_50%,var(--background))]";

/** "All methods", "All statuses": the choice that clears a filter, from the filter's label. */
const allOf = (label: string) => {
  const l = label.toLowerCase();
  return `All ${/(s|x|ch|sh)$/.test(l) ? `${l}es` : `${l}s`}`;
};

const compare = (a: unknown, b: unknown) => {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true });
};

type MenuItemProps = {
  children?: ReactNode;
  disabled?: boolean;
  variant?: "default" | "destructive";
  onClick?: (e: React.MouseEvent) => void;
};

/** What a row's actions are, with the nothing and the dividers left out and the fragments opened. */
function actionsOf(node: ReactNode): ReactNode[] {
  return Children.toArray(node).flatMap((c) => {
    if (isValidElement<{ children?: ReactNode }>(c)) {
      if (c.type === Fragment) return actionsOf(c.props.children);
      if (c.type === DropdownMenuSeparator) return [];
    }
    return [c];
  });
}

/**
 * A row's menu as it is drawn: the fragments opened, and a divider only between two groups, so an action left out
 * for one row (Disable on your own) never leaves a line at an end or two lines together.
 */
function menuOf(node: ReactNode): ReactNode[] {
  // Each entry keeps its key, under the key of the fragment it came from, so two fragments' entries never clash.
  const flat = (n: ReactNode, under: string): ReactNode[] =>
    Children.toArray(n).flatMap((c) => {
      if (!isValidElement<{ children?: ReactNode }>(c)) return [c];
      const key = `${under}${String(c.key)}`;
      return c.type === Fragment ? flat(c.props.children, key) : [cloneElement(c, { key })];
    });
  const line = (c: ReactNode) => isValidElement(c) && c.type === DropdownMenuSeparator;
  const out: ReactNode[] = [];
  for (const c of flat(node, ""))
    if (!line(c) || (out.length > 0 && !line(out.at(-1)))) out.push(c);
  if (line(out.at(-1))) out.pop();
  return out;
}

/**
 * The table (DAT-01, DAT-14), on TanStack: sortable headings, a search box, faceted filters, "1-50 of N" paging, a
 * sticky header and first column with a shadow where more is out of sight, a row-actions menu. Below 768px it is a
 * list of Items drawn from `mobile`, so nothing scrolls sideways on a phone.
 */
export function DataTable<T extends RowData>({
  data,
  columns,
  getRowId,
  caption,
  mobile,
  loading,
  empty,
  searchable = true,
  searchLabel = "Search",
  pageSize = 50,
  rowActions,
  rowLabel,
  onRowClick,
  toolbar,
  noun = { one: "item", other: "items" },
  hideCount = false,
  stickyFirst = true,
  initialSort,
}: DataTableProps<T>) {
  const narrow = useIsNarrow();
  const [sorting, setSorting] = useState<SortingState>(
    initialSort ? [{ id: initialSort.id, desc: !!initialSort.desc }] : [],
  );
  const [globalFilter, setGlobalFilter] = useState("");
  const [facets, setFacets] = useState<Record<string, string>>({});
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize });

  const facetCols = useMemo(
    () =>
      columns.flatMap((c) =>
        c.facet ? [{ id: c.id, ...c.facet, all: c.facet.all ?? allOf(c.facet.label) }] : [],
      ),
    [columns],
  );
  const options = useMemo(
    () =>
      Object.fromEntries(
        facetCols.map((f) => [
          f.id,
          [...new Set(data.map((r) => f.value(r)).filter((v): v is string => !!v))].sort(compare),
        ]),
      ),
    [data, facetCols],
  );
  const visible = useMemo(
    () => data.filter((r) => facetCols.every((f) => !facets[f.id] || f.value(r) === facets[f.id])),
    [data, facets, facetCols],
  );

  const defs = useMemo<LegacyColumnDef<T>[]>(
    () =>
      columns.map((c) => ({
        id: c.id,
        header: c.header,
        accessorFn: (r: T) => (c.sort ? c.sort(r) : null),
        enableSorting: !!c.sort,
        sortingFn: (a: LegacyRow<T>, b: LegacyRow<T>, id: string) =>
          compare(a.getValue(id), b.getValue(id)),
      })),
    [columns],
  );

  const table = useLegacyTable<T>({
    data: visible,
    columns: defs,
    getRowId,
    state: { sorting, globalFilter, pagination },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onPaginationChange: setPagination,
    globalFilterFn: (row, _id, value) => {
      const q = String(value ?? "")
        .trim()
        .toLowerCase();
      if (!q) return true;
      return columns.some((c) => c.search?.(row.original)?.toLowerCase().includes(q));
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  // A new search or filter starts on the first page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on these only
  useEffect(() => setPagination((p) => ({ ...p, pageIndex: 0 })), [globalFilter, facets]);

  const rows = table.getRowModel().rows;
  const total = table.getFilteredRowModel().rows.length;
  const pages = Math.max(1, Math.ceil(total / pagination.pageSize));
  const first = total === 0 ? 0 : pagination.pageIndex * pagination.pageSize + 1;
  const last = Math.min(total, (pagination.pageIndex + 1) * pagination.pageSize);

  // Shadows at the edges where the table has more to scroll to.
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = () => {
    const el = scroller.current;
    if (!el) return;
    setEdges({
      left: el.scrollLeft > 1,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
    });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: measure again when the shape changes
  useEffect(measure, [rows.length, narrow, loading, columns]);

  /**
   * The menu of a row. In a phone row's corner (`corner`) its button is drawn 28px under a finger too, its middle on
   * the title's line and its dots at the row's padding, so the box it lights never spills over a one-line row or
   * covers the badge under it; a ::before 8px wider all round keeps the 44px a finger needs.
   */
  const actionsFor = (r: T, corner = false) => {
    const items = rowActions?.(r);
    // A row with nothing to offer gets no menu at all.
    if (items == null || items === false || (Array.isArray(items) && items.length === 0))
      return null;
    // A menu of nothing but a disabled line is no menu. Even one action stays in the menu, so every row of a list
    // offers its actions the same way, at the same place.
    const all = actionsOf(items);
    const only = all.length === 1 ? all[0] : undefined;
    if (
      all.length === 0 ||
      (isValidElement<MenuItemProps>(only) && only.type === DropdownMenuItem && only.props.disabled)
    )
      return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className={
                corner
                  ? "relative size-7 before:absolute before:-inset-2 before:content-['']"
                  : undefined
              }
              aria-label={rowLabel ? `Actions for ${rowLabel(r)}` : "Actions"}
            />
          }
        >
          <MoreHorizontalIcon aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">{menuOf(items)}</DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const anyFilter = !!globalFilter || Object.values(facets).some(Boolean);
  const hasSearch = searchable && columns.some((c) => c.search);

  if (loading) return <TableSkeleton />;
  if (data.length === 0 && empty) return <>{empty}</>;

  return (
    <div className="flex flex-col gap-3">
      {hasSearch || facetCols.length > 0 || toolbar ? (
        <div className="flex flex-wrap items-center gap-2">
          {hasSearch ? (
            <InputGroup className="w-full bg-transparent sm:max-w-xs">
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={searchLabel}
                placeholder={`${searchLabel}…`}
                value={globalFilter}
                onChange={(e) => setGlobalFilter(e.target.value)}
              />
            </InputGroup>
          ) : null}
          {facetCols.map((c) => (
            <Dropdown
              key={c.id}
              aria-label={c.label}
              className="w-auto"
              value={facets[c.id] ?? ""}
              onChange={(e) => setFacets((f) => ({ ...f, [c.id]: e.target.value }))}
            >
              <option value="">{c.all}</option>
              {options[c.id]?.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </Dropdown>
          ))}
          {toolbar ? <div className="ml-auto flex items-center gap-2">{toolbar}</div> : null}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState
          title={anyFilter ? "Nothing matches" : "Nothing here yet"}
          description={anyFilter ? "Try a different search or clear the filters." : undefined}
          action={
            anyFilter ? (
              <Button
                variant="outline"
                onClick={() => {
                  setGlobalFilter("");
                  setFacets({});
                }}
              >
                Clear search and filters
              </Button>
            ) : undefined
          }
        />
      ) : narrow ? (
        <ItemGroup className="gap-2" aria-label={caption}>
          {rows.map((row) => {
            const r = row.original;
            const title = <ItemTitle className="min-w-0">{mobile.title(r)}</ItemTitle>;
            const figure = mobile.figure?.(r);
            const badge = mobile.badge?.(r);
            const trailing = mobile.trailing?.(r);
            // A menu on its own sits in the top right corner, beside the title's line only, so the description and
            // its badge have the whole width under it. A row with a button of its own keeps both in a column.
            const corner = !trailing;
            const actions = actionsFor(r, corner);
            return (
              <Item
                key={row.id}
                variant="outline"
                size="sm"
                role="listitem"
                className="relative flex-nowrap items-start"
              >
                <ItemContent className="min-w-0">
                  <div
                    className={cn(
                      "flex items-start justify-between gap-3",
                      corner && actions && "pr-6",
                    )}
                  >
                    {onRowClick ? (
                      // The title is the button, and its ::after covers the whole item, so a press anywhere on it
                      // opens the row; the menu and any button of the row sit above it (z-10).
                      <button
                        type="button"
                        className="min-w-0 rounded-md text-left outline-none after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
                        onClick={() => onRowClick(r)}
                      >
                        {title}
                      </button>
                    ) : (
                      title
                    )}
                    {figure != null && figure !== false ? (
                      <span className="shrink-0 text-right font-medium tabular-nums">{figure}</span>
                    ) : null}
                  </div>
                  {mobile.description || (badge != null && badge !== false) ? (
                    <div className="flex items-start justify-between gap-3">
                      <ItemDescription className="min-w-0">
                        {mobile.description?.(r)}
                      </ItemDescription>
                      {badge != null && badge !== false ? (
                        <span className="shrink-0">{badge}</span>
                      ) : null}
                    </div>
                  ) : null}
                </ItemContent>
                {corner && actions ? (
                  <div className="absolute top-1.5 right-1.5 z-10">{actions}</div>
                ) : trailing ? (
                  <ItemActions className="relative z-10 -my-1 shrink-0">
                    {trailing}
                    {actions}
                  </ItemActions>
                ) : null}
              </Item>
            );
          })}
        </ItemGroup>
      ) : (
        <div className="relative rounded-xl border">
          <div
            ref={scroller}
            onScroll={measure}
            // Under a mouse a long table scrolls in its own box, so its header stays in view; under a finger the page
            // scrolls as one, as two scrolls one inside the other fight a swipe (T-F06), and paging keeps it short.
            className="overflow-auto rounded-xl pointer-fine:max-h-[70dvh]"
            // A scrollable region is reachable by keyboard so it can be scrolled without a pointer.
            tabIndex={0}
            role="region"
            aria-label={`${caption}, scrollable`}
          >
            <table className="w-full caption-bottom text-sm" aria-label={caption}>
              <TableHeader className="sticky top-0 z-10 bg-card">
                {table.getHeaderGroups().map((hg) => (
                  <TableRow key={hg.id} className="hover:bg-transparent">
                    {hg.headers.map((h, i) => {
                      const col = columns.find((c) => c.id === h.column.id);
                      if (!col) return null;
                      const sorted = h.column.getIsSorted();
                      return (
                        <TableHead
                          key={h.id}
                          aria-sort={
                            sorted === "asc"
                              ? "ascending"
                              : sorted === "desc"
                                ? "descending"
                                : undefined
                          }
                          className={cn(
                            col.align === "end" && "text-right",
                            stickyFirst && i === 0 && "sticky left-0 z-20 bg-card",
                            edges.left && i === 0 && "shadow-[1px_0_0_var(--border)]",
                            col.className,
                          )}
                        >
                          {col.sort ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className={cn(
                                // As far out as the cell's own padding and no further, or the last column's
                                // button would reach past the table and give it a scrollbar.
                                "-mx-2 font-medium",
                                col.align === "end" && "flex-row-reverse",
                              )}
                              onClick={h.column.getToggleSortingHandler()}
                            >
                              {col.header}
                              {sorted === "asc" ? (
                                <ArrowUpIcon aria-hidden="true" />
                              ) : sorted === "desc" ? (
                                <ArrowDownIcon aria-hidden="true" />
                              ) : (
                                <ArrowUpDownIcon aria-hidden="true" className="opacity-50" />
                              )}
                            </Button>
                          ) : (
                            // design: the size of the sort buttons' text (Button size sm), so no heading is larger than another
                            <span className="inline-flex h-7 items-center text-[0.8rem]">
                              {col.header}
                            </span>
                          )}
                        </TableHead>
                      );
                    })}
                    {rowActions ? (
                      <TableHead
                        className={cn(
                          "sticky right-0 z-20 w-px bg-card",
                          edges.right && "shadow-[-1px_0_0_var(--border)]",
                        )}
                      >
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    ) : null}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.id}
                    // A row that opens is a target: 44px tall under a finger (T-BILLS-01).
                    className={cn(onRowClick && "h-11 cursor-pointer pointer-fine:h-auto")}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                  >
                    {columns.map((col, i) => (
                      <TableCell
                        key={col.id}
                        className={cn(
                          col.align === "end" && "text-right tabular-nums",
                          stickyFirst && i === 0 && "sticky left-0 z-[1] bg-background",
                          ROW_TINT,
                          edges.left && i === 0 && "shadow-[1px_0_0_var(--border)]",
                          col.className,
                        )}
                      >
                        {col.cell(row.original)}
                      </TableCell>
                    ))}
                    {rowActions ? (
                      // The menu stays on screen when the table scrolls sideways (T-F05).
                      <TableCell
                        className={cn(
                          "sticky right-0 z-[1] w-px whitespace-nowrap bg-background text-right",
                          ROW_TINT,
                          edges.right && "shadow-[-1px_0_0_var(--border)]",
                        )}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {/* A flex box, so the button or the "…" is centred in the row and not set on a text baseline. */}
                        <div className="flex items-center justify-end">
                          {actionsFor(row.original)}
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </table>
          </div>
          {/* With a menu column, its own edge marks that there is more; a shade would lie over the menu. */}
          {edges.right && !rowActions ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-6 rounded-r-xl bg-gradient-to-l from-foreground/10 to-transparent"
            />
          ) : null}
        </div>
      )}

      {total > 0 && (pages > 1 || !hideCount) ? (
        <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <p aria-live="polite" className="tabular-nums">
            {pages > 1
              ? `${first}-${last} of ${total}`
              : `${total} ${total === 1 ? noun.one : noun.other}`}
          </p>
          {pages > 1 ? (
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous page"
                disabled={!table.getCanPreviousPage()}
                onClick={() => table.previousPage()}
                icon={<ChevronLeftIcon />}
              ></Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next page"
                disabled={!table.getCanNextPage()}
                onClick={() => table.nextPage()}
                icon={<ChevronRightIcon />}
              ></Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
