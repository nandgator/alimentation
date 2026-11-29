import { CompassIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/components/ui/empty";
import { PageHeader } from "./PageHeader";

/**
 * For a 404, a screen this role may not open, and a kitchen the person is not a member of (NAV-10): one page, one
 * way out. It has its own H1 and title, so focus and the document title follow like any route; the card says why,
 * and does not name the page a second time.
 */
export function NotAvailable({
  title = "Not available",
  children = "It may have moved, or your role here does not include it.",
  backTo,
  backLabel = "Go back",
  icon: Icon = CompassIcon,
}: {
  title?: string;
  children?: ReactNode;
  /** Where the one action leads; omitted, it goes to the root. */
  backTo?: string;
  backLabel?: string;
  /** A lock for a screen the person may not open; a compass for one that is not there. */
  icon?: LucideIcon;
}) {
  return (
    <div className="mx-auto w-full max-w-xl">
      <PageHeader title={title} />
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Icon aria-hidden="true" />
          </EmptyMedia>
          <EmptyDescription>{children}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link href={backTo ?? "/"} />} nativeButton={false}>
            {backLabel}
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}
