import { Building2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { ApiFailure, postJson } from "@/api";
import { NotAvailable, PageHeader, toast } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ALL_KITCHENS } from "../kitchens.ts";
import { useSession } from "../session.tsx";
import { keptToken } from "./outside/keptToken.ts";
import { OutsideLayout } from "./outside/Layout.tsx";

const kept = keptToken("pending-office");

interface Answer {
  organisation: { id: string; name: string };
  joined: boolean;
}

const ask = (token: string, confirm: boolean) =>
  postJson<Answer>("/api/organisations/join", { token, confirm });

const ended = (e: unknown) =>
  e instanceof ApiFailure && (e.code === "invite_invalid" || e.status === 422);

/**
 * `/join-office#token`: where a link to a head office lands. It says whose it is once the person is signed in, and
 * joining is a click, so opening a link never changes anything alone.
 */
export function JoinOffice() {
  const { me, refresh } = useSession();
  const [, go] = useLocation();
  const hash = window.location.hash.slice(1);
  const token = hash || kept.get();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const signedIn = !!me?.account;

  useEffect(() => {
    if (hash) kept.set(hash);
  }, [hash]);

  useEffect(() => {
    if (!token || !signedIn) return;
    let live = true;
    ask(token, false).then(
      (a) => live && setAnswer(a),
      (e) => live && setFailure(e instanceof Error ? e : new Error("That did not work.")),
    );
    return () => {
      live = false;
    };
  }, [token, signedIn]);

  const join = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const a = await ask(token, true);
      kept.clear();
      await refresh();
      toast.success(`You have joined the head office of ${a.organisation.name}.`);
      go(`/app/org/${a.organisation.id}`, { replace: true });
    } catch (e) {
      setFailure(e instanceof Error ? e : new Error("That did not work. Try again."));
      setBusy(false);
    }
  };

  if (!token || ended(failure))
    return (
      <OutsideLayout width="max-w-xl">
        <NotAvailable
          title={token ? "This link no longer works" : "This link is incomplete"}
          backTo={ALL_KITCHENS}
          backLabel="Go to your kitchens"
        >
          {token
            ? "It has expired, was already used, or a newer one took its place. Ask whoever sent it for a new one."
            : "Part of the link is missing. Ask whoever sent it for a new one."}
        </NotAvailable>
      </OutsideLayout>
    );

  const name = answer?.organisation.name;
  return (
    <OutsideLayout width="max-w-md" centred>
      <div className="flex w-full flex-col gap-4">
        <PageHeader
          title={name ? `Join ${name}` : "Join a head office"}
          description="You were sent a link to join the head office of an organisation."
          className="mb-0"
        />
        <Card>
          <CardHeader>
            <Building2Icon className="size-6 text-primary" aria-hidden="true" />
            <CardTitle>{name ?? "You have been invited"}</CardTitle>
            <CardDescription>
              You will see the monthly totals of the kitchens that share them, and no names. The
              others in the head office will see your name and email address.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {failure ? (
              <Alert variant="destructive">
                <AlertDescription>{failure.message}</AlertDescription>
              </Alert>
            ) : null}
            {me === undefined || (signedIn && !answer && !failure) ? (
              <Skeleton className="h-11 w-full" />
            ) : !signedIn ? (
              <Button
                nativeButton={false}
                render={<Link href={`/signin?next=${encodeURIComponent("/join-office")}`} />}
              >
                Sign in to join
              </Button>
            ) : answer?.joined ? (
              <>
                <p className="text-sm">You are in this head office already.</p>
                <Button
                  nativeButton={false}
                  render={<Link href={`/app/org/${answer.organisation.id}`} />}
                >
                  Open {name}
                </Button>
              </>
            ) : (
              <Button loading={busy} loadingText="Joining…" onClick={() => void join()}>
                Join
              </Button>
            )}
            {me?.account ? (
              <p className="text-sm text-muted-foreground">Signed in as {me.account.email}.</p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </OutsideLayout>
  );
}
