import { CompassIcon, type LucideIcon } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/components/ui/empty";
import { ALL_KITCHENS } from "../kitchens.ts";

/**
 * The answer to every address that is not for the person: a page that is not there, a screen of another
 * role, a kitchen they are not in. A page of its own, with the way out.
 */
// Not the kit's NotAvailable, which sits inside a page: this one stands for the page, so it can offer to try again and
// the list of kitchens, as the shell's own failures need (sign-in, a page that broke, a kitchen not reached).
export function Unavailable({
  title,
  reason,
  home = ALL_KITCHENS,
  homeLabel = "Go to your home",
  showKitchens = true,
  onRetry,
  icon: Icon = CompassIcon,
}: {
  title: string;
  reason: string;
  home?: string;
  homeLabel?: string;
  showKitchens?: boolean;
  /** For a fault that may pass: a way to ask again. */
  onRetry?: () => void;
  /** A lock for a screen of another role. */
  icon?: LucideIcon;
}) {
  return (
    <Empty className="mx-auto max-w-lg py-16">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <h1
          tabIndex={-1}
          data-slot="empty-title"
          className="text-xl font-semibold tracking-tight outline-none"
        >
          {title}
        </h1>
        <EmptyDescription>{reason}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center">
        {onRetry ? (
          <Button type="button" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
        <Button
          variant={onRetry ? "outline" : "default"}
          nativeButton={false}
          render={<Link href={home} />}
        >
          {homeLabel}
        </Button>
        {showKitchens ? (
          <Button variant="outline" nativeButton={false} render={<Link href={ALL_KITCHENS} />}>
            All kitchens
          </Button>
        ) : null}
      </EmptyContent>
    </Empty>
  );
}
