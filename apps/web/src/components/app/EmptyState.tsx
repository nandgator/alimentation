import { CircleDashedIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

/** Nothing here yet (NAV-12): one icon for every empty list (a dashed circle: nothing in it yet), one sentence saying what this is and why it is empty, and the action that fills it. */
export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: ReactNode;
  /** The one primary action, usually a Button. */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <Empty className={className ?? "min-h-60 border px-6 py-14"}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <CircleDashedIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
