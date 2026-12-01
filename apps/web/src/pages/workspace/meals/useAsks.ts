import type { IsoDate } from "@alimentation/core";
import { useCallback, useState } from "react";
import { api } from "@/api";
import { toast } from "@/components/app";
import { PLATE_ROUTES, requestWords } from "../../../plates.ts";
import { useWorkspace } from "../context.tsx";

/**
 * What can be done to an ask: the cook (or the admin) accepts or declines it, the person who made it withdraws it. Each
 * answers with the kitchen as it now stands (the bootstrap is patched by the save), says what happened, and calls
 * `onDone` so the screen can fetch what it holds apart from the kitchen (the day's log, the prep).
 */
export function useAsks(onDone?: () => void) {
  const ws = useWorkspace();
  const { boot } = ws;
  const [busyId, setBusyId] = useState<string | null>(null);
  const words = useCallback(
    (id: string) => {
      const r = boot.requests.find((x) => x.id === id);
      return r ? requestWords(boot, r, boot.today as IsoDate) : "that ask";
    },
    [boot],
  );

  const run = useCallback(
    async (id: string, path: string, body: unknown, done: string) => {
      setBusyId(id);
      try {
        await api.post(`${ws.api}${path}`, body);
        toast.success(done);
        onDone?.();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
      } finally {
        setBusyId(null);
      }
    },
    [ws.api, onDone],
  );

  return {
    busyId,
    accept: (id: string) =>
      run(id, PLATE_ROUTES.decide(id), { decision: "accept" }, `Accepted: ${words(id)}.`),
    decline: (id: string, note: string | null) =>
      run(id, PLATE_ROUTES.decide(id), { decision: "decline", note }, "Declined."),
    withdraw: (id: string) => run(id, PLATE_ROUTES.withdraw(id), {}, "Ask withdrawn."),
  };
}
