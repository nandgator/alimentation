import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";
import { z } from "zod";
import { api, postJson } from "@/api";
import { AppForm, ConfirmAction, FormDialog, FormField, toast, useAppForm } from "@/components/app";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { date } from "@/format";
import { useRead } from "@/hooks/use-read";
import { useWorkspace } from "../context.tsx";
import {
  disableWords,
  enabledWords,
  type Invite,
  inviteEmail,
  inviteOf,
  type Member,
} from "./model.ts";
import { PersonDialog } from "./PersonForm.tsx";

const inviteSchema = z.object({
  email: z.email("Enter an email address, like name@example.org.").max(254),
});

function InviteDialog({
  member,
  invites,
  onClose,
  onMade,
}: {
  member: Member;
  invites: readonly Invite[];
  onClose: () => void;
  onMade: () => void;
}) {
  const ws = useWorkspace();
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const form = useAppForm(inviteSchema, {
    // The address the last link was made for, else a contact that is an email address; a phone number is not one.
    email: inviteEmail(member, invites),
  });
  // Fixed when the dialog opens: making the link must not rename the dialog under the person.
  const [earlier] = useState(() => inviteOf(member, invites));
  // The row nobody has signed in as yet.
  const row = member;
  const title = earlier ? `New link for ${member.name}` : `Invite ${member.name}`;

  if (link)
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              Send this link to {member.name}. It works once, for 7 days, and only with the email
              you typed.
            </DialogDescription>
          </DialogHeader>
          <Input
            readOnly
            value={link}
            aria-label="Invitation link"
            onFocus={(e) => e.currentTarget.select()}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Done
            </Button>
            <Button
              type="button"
              onClick={() =>
                void navigator.clipboard?.writeText(link).then(() => {
                  setCopied(true);
                  toast.success("Link copied.");
                })
              }
            >
              {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
              {copied ? "Copied" : "Copy link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={
        earlier
          ? `A link made for ${earlier.email} is out and works until ${date(earlier.expiresAt.slice(0, 10))}. Making a new link stops that one working.`
          : "They sign in with this address."
      }
      formId="invite-form"
      submitLabel="Make a link"
      busyLabel="Making a link…"
      submitting={form.formState.isSubmitting}
      dirty={form.formState.isDirty}
    >
      <AppForm
        form={form}
        id="invite-form"
        serverFields={{ invalid: "email" }}
        onSubmit={async (v) => {
          const r = await postJson<{ link: string }>(`${ws.api}/people/${row.id}/invite`, {
            email: v.email,
          });
          setLink(r.link);
          onMade();
        }}
      >
        <FormField name="email" label={`${member.name}’s email`} required>
          {(f) => (
            <Input
              {...f}
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          )}
        </FormField>
      </AppForm>
    </FormDialog>
  );
}

type Open =
  | { kind: "add" }
  | { kind: "edit" | "invite" | "cancelInvite" | "disable"; member: Member }
  | null;

/**
 * The dialogs a person can be opened in, shared by the list and the person's page: add, edit, invite, cancel a link
 * and disable.
 * Render `node` once; call the openers from a button or a menu.
 */
export function usePersonDialogs(): {
  node: ReactNode;
  add: () => void;
  edit: (m: Member) => void;
  invite: (m: Member) => void;
  /** Takes back the link that is out for them, after asking. */
  cancelInvite: (m: Member) => void;
  disable: (m: Member) => void;
  enable: (m: Member) => void;
  /** The invitations with a link out: empty for anyone but the admin, who alone is told. */
  invites: Invite[];
} {
  const ws = useWorkspace();
  const found = useRead<Invite[]>(ws.role === "admin" ? `${ws.api}/people/invites` : null);
  const [open, setOpen] = useState<Open>(null);
  const close = useCallback(() => setOpen(null), []);

  const enable = (m: Member) => {
    void api
      .patch(`${ws.api}/people/${m.id}`, { status: "ACTIVE" })
      .then(() => {
        toast.success(enabledWords(m, ws.boot.today));
      })
      .catch((e: unknown) =>
        toast.error(e instanceof Error ? e.message : "That did not work. Try again."),
      );
  };

  const node = (
    <>
      <PersonDialog
        open={open?.kind === "add" || open?.kind === "edit"}
        member={open?.kind === "edit" ? open.member : null}
        onOpenChange={(o) => !o && close()}
      />
      {open?.kind === "invite" ? (
        <InviteDialog
          member={open.member}
          invites={found.data ?? []}
          onClose={close}
          onMade={found.reload}
        />
      ) : null}
      {open?.kind === "cancelInvite" ? (
        <ConfirmAction
          level="confirm"
          open
          onOpenChange={(o) => !o && close()}
          title={`Cancel the link for ${open.member.name}?`}
          description={(() => {
            const out = inviteOf(open.member, found.data ?? []);
            return `${out ? `The link made for ${out.email}` : "Their link"} stops working. Whoever has it is told to ask for a new one. You can make a new link at any time.`;
          })()}
          confirmLabel="Cancel link"
          cancelLabel="Keep it"
          onConfirm={async () => {
            const m = open.member;
            await api.del(`${ws.api}/people/${m.id}/invite`);
            found.reload();
            toast.success(`The link for ${m.name} is cancelled.`);
          }}
        />
      ) : null}
      {open?.kind === "disable" ? (
        <ConfirmAction
          level="confirm"
          open
          onOpenChange={(o) => !o && close()}
          title={`Disable ${open.member.name}?`}
          description={disableWords(open.member, ws.boot.today, ws.money)}
          confirmLabel="Disable"
          onConfirm={async () => {
            const m = open.member;
            await api.patch(`${ws.api}/people/${m.id}`, { status: "DISABLED" });
            toast.success(`${m.name} is disabled.`);
          }}
        />
      ) : null}
    </>
  );

  return {
    node,
    add: () => setOpen({ kind: "add" }),
    edit: (member) => setOpen({ kind: "edit", member }),
    invite: (member) => setOpen({ kind: "invite", member }),
    cancelInvite: (member) => setOpen({ kind: "cancelInvite", member }),
    disable: (member) => setOpen({ kind: "disable", member }),
    enable,
    invites: found.data ?? [],
  };
}
