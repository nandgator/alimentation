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
    <Empty
      className={
        // A phone, held either way, gets it compact, so the action under it is on the first screen.
        className ??
        "border px-4 py-8 sm:min-h-60 sm:px-6 sm:py-14 short:min-h-0 short:px-4 short:py-8"
      }
    >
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
