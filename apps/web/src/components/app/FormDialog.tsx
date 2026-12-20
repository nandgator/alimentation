import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsNarrow } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { SOLID_DESTRUCTIVE } from "./styles";

/** How long a form takes to leave the screen; a parent that removes the form must wait this long to let it. */
export const LEAVE_MS = 200;

/**
 * Runs `done` once a form has had time to leave, or at once if the person does anything meanwhile (a press or a
 * key): the next thing they open must not meet the form that is still being removed. Returns a way to cancel.
 */
export function afterLeaving(done: () => void): () => void {
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    for (const type of ["pointerdown", "keydown"]) document.removeEventListener(type, finish, true);
    done();
  };
  const timer = setTimeout(finish, LEAVE_MS);
  for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, finish, true);
  return () => {
    over = true;
    clearTimeout(timer);
    for (const type of ["pointerdown", "keydown"]) document.removeEventListener(type, finish, true);
  };
}

export interface FormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  /** The form body. Give its `<AppForm>` the `id` below so the footer's button can submit it. */
  children: ReactNode;
  /** The id of the form inside, so the sticky footer's primary button submits it. */
  formId: string;
  submitLabel?: string;
  /** Replaces the label while the form submits. */
  busyLabel?: string;
  submitting?: boolean;
  submitDisabled?: boolean;
  cancelLabel?: string;
  /** Buttons for other things to do with what the form is about, on the left of the footer (Retire, say). */
  leading?: ReactNode;
  /** True when the form has unsaved changes: closing then asks "Discard changes?". */
  dirty?: boolean;
  /** Called after the person confirms discarding, before the dialog closes. Reset the form here. */
  onDiscard?: () => void;
  /** Focus starts on the title on a wide screen too, for a form whose first control opens a picker. */
  focusTitle?: boolean;
  /** `wide` for a form that is a table, such as the menu grid: it has the room, instead of scrolling sideways in a narrow box. */
  /**
   * `sheet` for a long form (the rules, a new item): a panel from the right on a wide screen, the full height with
   * the footer in view, not a dialog that scrolls inside itself. A phone has a sheet from the bottom for every form.
   */
  size?: "default" | "wide" | "sheet";
}

// A dialog that closes takes its own history entry back, and that Back is heard by every other dialog still open
// (the one beneath it, say) as if the person had pressed it. This listener is added first, so it runs before theirs
// and tells them whether the Back they hear is one a dialog made itself.
let ownBack = false;
let heardOwnBack = false;
if (typeof window !== "undefined")
  window.addEventListener("popstate", () => {
    heardOwnBack = ownBack;
    ownBack = false;
  });

/**
 * A form in a dialog (FRM-04, FRM-17, NAV-16). On ≥768px a Dialog; on a phone (below 768px, or on its side) a
 * full-height bottom Sheet. Either way: a header with the title and a close button, a body that scrolls, with the
 * description as its first line so the form gets the height, and a footer that stays in view with the secondary
 * action first and the primary last. A dirty form asks "Discard changes?" before it closes by any route (Esc, the
 * scrim, Cancel, the close button, the Back button). Opening adds a history entry, so Back closes it rather than
 * leaving the page.
 * On a phone, focus starts on the title, so the keyboard does not open until a field is chosen.
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  formId,
  submitLabel = "Save",
  busyLabel = "Saving…",
  submitting = false,
  submitDisabled = false,
  cancelLabel = "Cancel",
  leading,
  dirty = false,
  onDiscard,
  focusTitle = false,
  size = "default",
}: FormDialogProps) {
  const narrow = useIsNarrow();
  const [asking, setAsking] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const token = useId();
  const pushed = useRef(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // Read when Back is pressed, so a caller that passes a new function on every render does not set the entry up again.
  const closeRef = useRef(onOpenChange);
  closeRef.current = onOpenChange;

  // What is on screen follows `open` one beat behind it, so the form is drawn closed first and then opens (and a form
  // that is mounted already open still comes in), and on the way out it is closed first and only then asked to go.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!open) return setShown(false);
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const leaving = useRef<() => void>(undefined);
  useEffect(() => () => leaving.current?.(), []);
  const leave = useCallback(() => {
    setShown(false);
    leaving.current?.();
    leaving.current = afterLeaving(() => onOpenChange(false));
  }, [onOpenChange]);
  const leaveRef = useRef(leave);
  leaveRef.current = leave;

  const finish = useCallback(() => {
    setAsking(false);
    leave();
  }, [leave]);

  /** Every way of closing comes here: it closes, or asks first. */
  const request = useCallback(
    (next: boolean) => {
      if (next) return onOpenChange(true);
      if (dirtyRef.current && !submitting) setAsking(true);
      else leave();
    },
    [onOpenChange, submitting, leave],
  );

  // The history entry: Back closes the dialog (asking first if it is dirty and keeping it open meanwhile).
  // It follows what is on screen (`shown`), not `open`, so the entry is taken back when the form starts to leave and not
  // when it is removed a moment later: a Back pressed in between would otherwise go one page too far.
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => {
      window.history.pushState({ formDialog: token }, "");
      pushed.current = true;
    }, 0);
    const onPop = () => {
      if (heardOwnBack || !pushed.current) return;
      pushed.current = false;
      if (dirtyRef.current) {
        window.history.pushState({ formDialog: token }, "");
        pushed.current = true;
        setAsking(true);
      } else leaveRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      clearTimeout(t);
      window.removeEventListener("popstate", onPop);
      // Only its own entry is taken back: a page the form moved on to (a new kitchen's, say) is left where it is.
      if (pushed.current) {
        pushed.current = false;
        if (window.history.state?.formDialog === token) {
          ownBack = true;
          window.history.back();
        }
      }
    };
  }, [shown, token]);

  const footer = (
    // design: the footer keeps clear of the home indicator, which only the browser can measure
    <div className="flex flex-row items-center justify-end gap-2 border-t bg-popover p-4 pb-[max(--spacing(4),env(safe-area-inset-bottom))]">
      {leading ? <div className="mr-auto flex flex-wrap items-center gap-2">{leading}</div> : null}
      {/* Cancel is a secondary button, beside the primary one on a phone too: two stacked bars cost a quarter of the screen. */}
      <Button type="button" variant="secondary" onClick={() => request(false)}>
        {cancelLabel}
      </Button>
      <Button
        type="submit"
        form={formId}
        className="max-sm:flex-1"
        loading={submitting}
        loadingText={busyLabel}
        disabled={submitDisabled}
      >
        {submitLabel}
      </Button>
    </div>
  );

  const guard = (
    <AlertDialog open={asking} onOpenChange={setAsking}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>What you entered here will be lost.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className={SOLID_DESTRUCTIVE}
            onClick={() => {
              onDiscard?.();
              finish();
            }}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return (
    <>
      {narrow || size === "sheet" ? (
        <Sheet open={shown} onOpenChange={request}>
          <SheetContent
            side={narrow ? "bottom" : "right"}
            // Every form on a phone is the full height, whatever its length (the sheet's own `h-auto` is keyed to its
            // side, so the height must be too), and keeps clear of a notch at the top and on either side.
            className={
              narrow
                ? "gap-0 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] data-[side=bottom]:h-dvh data-[side=bottom]:max-h-dvh [&>[data-slot=sheet-close]]:top-[calc(--spacing(3)+env(safe-area-inset-top))] [&>[data-slot=sheet-close]]:right-[calc(--spacing(3)+env(safe-area-inset-right))]"
                : "gap-0 data-[side=right]:sm:max-w-xl"
            }
            initialFocus={titleRef}
          >
            <SheetHeader className="border-b">
              <SheetTitle ref={titleRef} tabIndex={-1} className="pr-10 text-lg outline-none">
                {title}
              </SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {description ? (
                <SheetDescription className="mb-4">{description}</SheetDescription>
              ) : null}
              {children}
            </div>
            {footer}
          </SheetContent>
        </Sheet>
      ) : (
        <Dialog open={shown} onOpenChange={request}>
          <DialogContent
            className={cn(
              "flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0",
              size === "wide" ? "sm:max-w-3xl" : "sm:max-w-lg",
            )}
            initialFocus={focusTitle ? titleRef : undefined}
          >
            <DialogHeader className="p-4">
              <DialogTitle ref={titleRef} tabIndex={-1} className="pr-10 text-lg outline-none">
                {title}
              </DialogTitle>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              {description ? (
                <DialogDescription className="mb-4">{description}</DialogDescription>
              ) : null}
              {children}
            </div>
            {footer}
          </DialogContent>
        </Dialog>
      )}
      {guard}
    </>
  );
}
