import {
  BanIcon,
  CalendarOffIcon,
  CheckCheckIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleDashedIcon,
  ClockIcon,
  type LucideIcon,
  MailIcon,
  TriangleAlertIcon,
  WalletIcon,
  ZapIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type Status =
  | "paid"
  | "owed"
  | "overdue"
  | "pending"
  | "confirmed"
  | "disputed"
  | "projected"
  | "active"
  | "invited"
  | "disabled"
  | "eating"
  | "skipping"
  | "kitchenOff";

const STATUS: Record<Status, { label: string; icon: LucideIcon; tone: string }> = {
  paid: { label: "Paid", icon: CheckCircle2Icon, tone: "bg-success-soft text-success-foreground" },
  owed: {
    label: "Still to pay",
    icon: WalletIcon,
    tone: "bg-warning-soft text-warning-foreground",
  },
  overdue: {
    label: "Overdue",
    icon: CircleAlertIcon,
    tone: "border-destructive/40 bg-background text-destructive",
  },
  pending: { label: "Pending", icon: ClockIcon, tone: "bg-warning-soft text-warning-foreground" },
  confirmed: {
    label: "Confirmed",
    icon: CheckCheckIcon,
    tone: "bg-success-soft text-success-foreground",
  },
  disputed: {
    label: "Not received",
    icon: TriangleAlertIcon,
    tone: "border-destructive/40 bg-background text-destructive",
  },
  projected: { label: "Projected", icon: CircleDashedIcon, tone: "bg-muted text-muted-foreground" },
  active: { label: "Active", icon: ZapIcon, tone: "bg-muted text-foreground" },
  invited: { label: "Invited", icon: MailIcon, tone: "bg-info-soft text-info-foreground" },
  disabled: { label: "Disabled", icon: BanIcon, tone: "bg-muted text-muted-foreground" },
  eating: {
    label: "Eating",
    icon: CheckCircle2Icon,
    tone: "bg-success-soft text-success-foreground",
  },
  skipping: { label: "Skipping", icon: CalendarOffIcon, tone: "bg-muted text-muted-foreground" },
  kitchenOff: { label: "Kitchen off", icon: BanIcon, tone: "bg-muted text-muted-foreground" },
};

/** The word a status is drawn with. */
export const statusLabel = (s: Status): string => STATUS[s].label;

/** A status, always an icon and a word, never colour alone and never a dot (DAT-05). */
export function StatusBadge({
  status,
  label,
  className,
}: {
  status: Status;
  /** Replaces the word ("Paid in part"); the icon and tone stay. */
  label?: string;
  className?: string;
}) {
  const s = STATUS[status];
  const Icon = s.icon;
  return (
    <Badge variant="secondary" className={cn(s.tone, className)} data-status={status}>
      <Icon aria-hidden="true" data-icon="inline-start" />
      {label ?? s.label}
    </Badge>
  );
}
