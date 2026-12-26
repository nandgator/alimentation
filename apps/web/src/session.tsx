import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api, getJson, type Me, onSignedOut } from "./api.ts";
import { forgetReads } from "./hooks/use-read.ts";
import { forgetThisDevice } from "./pwa.ts";

interface Session {
  /** `undefined` while the first answer is awaited, `null` when the server cannot be reached. */
  me: Me | null | undefined;
  refresh(): Promise<Me | null>;
  signOut(): Promise<void>;
}

const Ctx = createContext<Session>({
  me: undefined,
  refresh: async () => null,
  signOut: async () => undefined,
});
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);

  const refresh = useCallback(async () => {
    // A request that fails (the server restarting, the network dropping) does not say the person is signed out:
    // only an answer with no account does. So it is asked again a few times before the page gives up.
    let next: Me | null = null;
    for (let attempt = 0; attempt < 5 && next === null; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
      next = await getJson<Me>("/api/me").catch(() => null);
    }
    if (next === null) {
      setMe((prev) => prev ?? null);
      return null;
    }
    const answer = next;
    setMe((prev) => {
      // A different person on the same device must not meet the last one's saved statements.
      if (prev?.account && answer.account && prev.account.id !== answer.account.id) {
        forgetReads();
        void forgetThisDevice();
      }
      // Signed out (the session ended): what was read for them goes with them.
      if (prev?.account && !answer.account) forgetReads();
      return answer;
    });
    return answer;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The session ends after a while: a request that finds it ended asks who the person is again, which shows the sign-in.
  useEffect(() => onSignedOut(() => void refresh()), [refresh]);

  const signOut = useCallback(async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      forgetReads();
      await forgetThisDevice();
      setMe(await getJson<Me>("/api/me").catch(() => null));
    }
  }, []);

  const value = useMemo(() => ({ me, refresh, signOut }), [me, refresh, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
