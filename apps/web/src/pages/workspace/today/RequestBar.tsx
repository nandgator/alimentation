import { useState } from "react";
import { toast } from "@/components/app";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import { api } from "../../../api.ts";
import { useWorkspace } from "../context.tsx";
import { shortDay } from "./days.ts";
import type { RollService } from "./roll.ts";

/**
 * A service on request counts nobody until they are added: the cook adds a person for the day, or takes them
 * off again, each with Undo. The roll below lists whoever is added.
 */
export function RequestBar({
  service,
  date,
  onChanged,
}: {
  service: RollService;
  date: string;
  onChanged: () => void;
}) {
  const ws = useWorkspace();
  const [pick, setPick] = useState("");
  const [off, setOff] = useState("");
  const [busy, setBusy] = useState(false);
  const here = new Set(service.rows.map((r) => r.person.id));
  const addable = ws.boot.people
    .filter(
      (p) =>
        p.role === "consumer" &&
        p.status === "ACTIVE" &&
        (p.activeFrom === null || p.activeFrom <= date) &&
        (p.activeTo === null || p.activeTo >= date) &&
        !here.has(p.id),
    )
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  const send = async (personId: string, off: boolean) => {
    const path = `${ws.api}/service-days`;
    if (off) await api.del(`${path}/${personId}/${service.service.id}/${date}`);
    else await api.post(path, { personId, serviceId: service.service.id, date });
    ws.reload();
    onChanged();
  };
  const run = async (personId: string, name: string, off: boolean) => {
    setBusy(true);
    try {
      await send(personId, off);
      setPick("");
      setOff("");
      toast.undo(
        off
          ? `${name} is off ${service.service.name} for ${shortDay(date)}.`
          : `${name} is added to ${service.service.name} for ${shortDay(date)}.`,
        async () => {
          try {
            await send(personId, !off);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Could not undo that.");
          }
        },
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">
        {service.service.name} is cooked only for those added.
      </span>
      <Dropdown
        aria-label={`Add someone to ${service.service.name}`}
        value={pick}
        onChange={(e) => setPick(e.target.value)}
        className="w-full sm:w-56"
      >
        <option value="">Add someone…</option>
        {addable.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Dropdown>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!ws.writable || busy || pick === ""}
        onClick={() => {
          const p = addable.find((x) => x.id === pick);
          if (p) void run(p.id, p.name, false);
        }}
      >
        Add
      </Button>
      {service.rows.length > 0 ? (
        <>
          <Dropdown
            aria-label={`Take someone off ${service.service.name}`}
            value={off}
            onChange={(e) => setOff(e.target.value)}
            className="w-full sm:w-56"
          >
            <option value="">Take off…</option>
            {service.rows.map((r) => (
              <option key={r.person.id} value={r.person.id}>
                {r.person.name}
              </option>
            ))}
          </Dropdown>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!ws.writable || busy || off === ""}
            onClick={() => {
              const r = service.rows.find((x) => x.person.id === off);
              if (r) void run(r.person.id, r.person.name, true);
            }}
          >
            Take off
          </Button>
        </>
      ) : null}
    </div>
  );
}
