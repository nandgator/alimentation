import type { IsoDate } from "@alimentation/core";
import { RequestList } from "@/components/app";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useBackClosesSheet } from "../../../shell/useBackClosesSheet.ts";
import { useWorkspace } from "../context.tsx";
import { useAsks } from "../meals/useAsks.ts";

/**
 * The asks waiting for the cook: each reads "Asha · Lunch Tue 3 Dec · Roti 5", with Accept and Decline (a note typed in
 * place). Decided asks stay listed below with their answer, so no one wonders what happened. Back closes it.
 */
export function AsksSheet({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after an ask is decided, so Today can fetch the day again. */
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const asks = useAsks(onDone);
  useBackClosesSheet(open, () => onOpenChange(false));
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] gap-2 rounded-t-xl sm:max-w-xl sm:mx-auto"
      >
        <SheetHeader className="pr-14">
          <SheetTitle>Asks</SheetTitle>
          <SheetDescription>
            Changes to a plate that people have asked for. Accepting one changes their plate at
            once.
          </SheetDescription>
        </SheetHeader>
        <div className="overflow-y-auto px-4 pb-4">
          <RequestList
            requests={boot.requests}
            words={boot}
            today={boot.today as IsoDate}
            nameOf={ws.nameOf}
            canDecide={ws.writable}
            busyId={asks.busyId}
            onAccept={(id) => void asks.accept(id)}
            onDecline={(id, note) => void asks.decline(id, note)}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
