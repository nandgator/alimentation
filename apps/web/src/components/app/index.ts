/**
 * The app kit (WP1): the shared pieces every screen is built from. Import from "@/components/app".
 *
 *   PageHeader, NotAvailable, EmptyState, PageSkeleton (+ Stats/Table/List/FormSkeleton)
 *   StatusBadge, Money, MoneyInput, CountInput, DateField, MonthPicker, UrlMonthPicker
 *   DataTable, FormDialog, ConfirmAction, ScrollTabs (+ ScrollStrip), FileDrop
 *   useAppForm, AppForm, FormField, SubmitButton, mapServerError
 *   toast
 *   CreatableCombobox, InlineCreate, PlateEditor, PlateSheet, SpecialFields, PlateSummary, RequestList (the plate kit;
 *   the logic is in "@/plates")
 * Hooks are in "@/hooks": usePageTitle, useUrlState, useMonthParam, useDelayedLoading, useIsNarrow, useMediaQuery.
 */
export { ChoiceCard } from "./ChoiceCard";
export { ConfirmAction, type ConfirmActionProps } from "./ConfirmAction";
export { CountInput } from "./CountInput";
export {
  type ComboOption,
  type ComboRow,
  CreatableCombobox,
  CreatableMultiCombobox,
  comboRows,
} from "./CreatableCombobox";
export { type DataColumn, DataTable, type DataTableProps, type MobileRow } from "./DataTable";
export { DateField, dateOf, isoOf } from "./DateField";
export { EmptyState } from "./EmptyState";
export { FileDrop } from "./FileDrop";
export { FormDialog, type FormDialogProps } from "./FormDialog";
export {
  AppForm,
  type FormControlProps,
  FormField,
  mapServerError,
  SubmitButton,
  useAppForm,
} from "./form";
export { InlineCreate } from "./InlineCreate";
export { Money } from "./Money";
export { MoneyInput, moneyInputPaise } from "./MoneyInput";
export { MonthPicker, shiftMonth, UrlMonthPicker } from "./MonthPicker";
export { MonthRangePicker } from "./MonthRangePicker";
export { NotAvailable } from "./NotAvailable";
export { InsideHub, PageHeader } from "./PageHeader";
export { PlateEditor } from "./PlateEditor";
export { PlateSheet } from "./PlateSheet";
export { PlateSummary } from "./PlateSummary";
export { QtyInput } from "./QtyInput";
export { RegionFields, regionParts, regionSummary } from "./RegionFields";
export { RequestList } from "./RequestList";
export { ScrollStrip, ScrollTabs } from "./ScrollTabs";
export { SpecialFields } from "./SpecialFields";
export { type Status, StatusBadge, statusLabel } from "./StatusBadge";
export {
  FormSkeleton,
  LinePlaceholder,
  ListSkeleton,
  PageSkeleton,
  StatsSkeleton,
  TableSkeleton,
} from "./skeletons";
export { toast } from "./toast";

// The /dev/kit page is not exported here, so it stays out of the main bundle: App.tsx mounts it lazily.
