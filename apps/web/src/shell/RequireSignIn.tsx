import { type ReactNode, useEffect } from "react";
import { useLocation } from "wouter";
import { OutsideLayout } from "../pages/outside/Layout.tsx";
import { useSession } from "../session.tsx";
import { ShellSkeleton } from "./ShellSkeleton.tsx";
import { Unavailable } from "./Unavailable.tsx";

/** For pages that need someone signed in: sends everyone else to sign in and brings them back. */
export function RequireSignIn({ children }: { children: ReactNode }) {
  const { me, refresh } = useSession();
  const [location, go] = useLocation();
  // `null` is a server that did not answer, which says nothing about whether the person is signed in.
  const signedOut = me !== undefined && me !== null && !me.account;
  useEffect(() => {
    if (signedOut)
      go(`/signin?next=${encodeURIComponent(location + window.location.search)}`, {
        replace: true,
      });
  }, [signedOut, location, go]);
  if (me === undefined) return <ShellSkeleton />;
  if (me === null)
    return (
      <OutsideLayout width="max-w-xl">
        <Unavailable
          title="The service is not answering"
          reason="Nothing came back from the server. Check your connection, then try again."
          showKitchens={false}
          onRetry={() => void refresh()}
        />
      </OutsideLayout>
    );
  if (signedOut) return null;
  return <>{children}</>;
}
