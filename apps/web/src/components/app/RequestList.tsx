import type { IsoDate, PlateRequest } from "@alimentation/core";
import { CheckIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { Words } from "@/catalogue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ago } from "@/format";
import { REQUEST_STATUS_WORD, requestWords } from "@/plates";
import { EmptyState } from "./EmptyState";

/**
 * The asks people have made to change a plate ("Asha · Lunch Tue 3 Dec · Roti 5"). The cook (and the admin) accept
 * with one tap or decline with an optional note, typed in place rather than in another dialog; the person who asked
 * can withdraw a pending one. A decided ask stays listed with its status and the cook's note, so no one wonders what
 * happened. The rows are the caller's to filter (`requests`).
 */
export function RequestList({
  requests,
  words,
  today,
  nameOf,
  canDecide,
  myId,
  busyId = null,
  onAccept,
  onDecline,
  onWithdraw,
  now = Date.now(),
}: {
  requests: readonly PlateRequest[];
  words: Words;
  today: IsoDate;
  nameOf: (personId: string) => string;
  canDecide: boolean;
  /** The reader's own person id, who may withdraw a pending ask of their own. */
  myId?: string;
  busyId?: string | null;
  onAccept: (id: string) => void;
  onDecline: (id: string, note: string | null) => void;
  onWithdraw?: (id: string) => void;
  now?: number;
}) {
  const [declining, setDeclining] = useState<string | null>(null);
  const [note, setNote] = useState("");
  if (requests.length === 0)
    return <EmptyState title="No asks" description="Plate changes people ask for show here." />;
  return (
    <ul className="flex flex-col gap-3">
      {requests.map((r) => {
        const pending = r.status === "pending";
        return (
          <li key={r.id} className="flex flex-col gap-2 rounded-lg border p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">{nameOf(r.personId)}</p>
                <p className="text-sm">{requestWords(words, r, today)}</p>
                <p className="text-xs text-muted-foreground">Asked {ago(r.requestedAt, now)}</p>
                {r.note ? <p className="text-sm text-muted-foreground">“{r.note}”</p> : null}
                {r.decisionNote ? (
                  <p className="text-sm text-muted-foreground">The cook said: “{r.decisionNote}”</p>
                ) : null}
              </div>
              <Badge variant={pending ? "secondary" : "outline"}>
                {REQUEST_STATUS_WORD[r.status]}
              </Badge>
            </div>
            {pending && canDecide ? (
              declining === r.id ? (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`decline-${r.id}`}>Why not? (optional)</Label>
                  <Textarea
                    id={`decline-${r.id}`}
                    rows={2}
                    maxLength={500}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="destructive"
                      disabled={busyId === r.id}
                      onClick={() => {
                        onDecline(r.id, note.trim() === "" ? null : note.trim());
                        setDeclining(null);
                        setNote("");
                      }}
                    >
                      Decline
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setDeclining(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex gap-2">
                  <Button type="button" disabled={busyId === r.id} onClick={() => onAccept(r.id)}>
                    <CheckIcon /> Accept
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busyId === r.id}
                    onClick={() => {
                      setDeclining(r.id);
                      setNote("");
                    }}
                  >
                    <XIcon /> Decline…
                  </Button>
                </div>
              )
            ) : null}
            {pending && !canDecide && onWithdraw && myId === r.personId ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                disabled={busyId === r.id}
                onClick={() => onWithdraw(r.id)}
              >
                Withdraw
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
