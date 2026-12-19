import { grantableActions, type Role } from "@alimentation/core";
import { ChevronDownIcon, PlugZapIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { ApiFailure, getJson, postJson } from "@/api";
import { ChoiceCard, PageHeader } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useLoad } from "../hooks/use-load.ts";
import { OutsideLayout, SignedIn } from "./outside/Layout.tsx";
import { ROLE_LABEL } from "./workspace/sections.ts";

interface Consent {
  client: { name: string; redirectHost: string };
  kitchens: { slug: string; name: string; roles: Role[] }[];
}

const REQUEST_PARAMS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "resource",
  "scope",
] as const;

const ROLE_HINT: Record<Role, string> = {
  admin: "Everything an admin may do here, as far as you allow it.",
  supplier: "What the cook may do here, as far as you allow it.",
  consumer: "Your own meals and payments, as far as you allow it.",
};

/** The checklist of what a role can give, grouped by area; the words are the ones the roles page uses. */
const groupsFor = (role: Role) => {
  const by = new Map<string, { id: string; what: string }[]>();
  for (const a of grantableActions(role)) by.set(a.area, [...(by.get(a.area) ?? []), a]);
  return [...by.entries()];
};

/**
 * One area of what the app may do: a box for the whole area, ticked, part-ticked or not, and, opened, a box for
 * each thing in it.
 */
function AreaChoice({
  area,
  list,
  off,
  setOn,
}: {
  area: string;
  list: { id: string; what: string }[];
  off: Set<string>;
  setOn: (ids: string[], on: boolean) => void;
}) {
  const on = list.filter((a) => !off.has(a.id)).length;
  const id = `area-${area.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  const one = list.length === 1 ? list[0] : undefined;
  if (one)
    // One thing in the area: its own words are the label, and there is nothing to open.
    return (
      <div className="flex min-h-12 items-center gap-3 rounded-lg border px-3">
        <Checkbox
          id={id}
          checked={!off.has(one.id)}
          onCheckedChange={(v) => setOn([one.id], Boolean(v))}
        />
        <FieldLabel htmlFor={id} className="grow flex-col items-start gap-0 py-3">
          {area}
          <span className="font-normal text-muted-foreground">{one.what}</span>
        </FieldLabel>
      </div>
    );
  return (
    <Collapsible className="rounded-lg border">
      <div className="flex min-h-12 items-center gap-3 pl-3">
        <Checkbox
          id={id}
          checked={on === list.length}
          indeterminate={on > 0 && on < list.length}
          onCheckedChange={(v) =>
            setOn(
              list.map((a) => a.id),
              Boolean(v),
            )
          }
        />
        <FieldLabel htmlFor={id} className="grow py-3">
          {area}
          <span className="font-normal text-muted-foreground">
            {on === list.length ? "All" : on === 0 ? "None" : `${on} of ${list.length}`}
          </span>
        </FieldLabel>
        <CollapsibleTrigger
          className="group/area flex min-h-11 items-center gap-1 rounded-md px-3 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          aria-label={`Each thing under ${area}`}
        >
          Each
          <ChevronDownIcon
            aria-hidden="true"
            className="size-4 transition-transform group-data-[panel-open]/area:rotate-180"
          />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <div className="flex flex-col gap-3 border-t px-3 py-3">
          {list.map((a) => (
            <Field key={a.id} orientation="horizontal">
              <Checkbox
                id={`allow-${a.id}`}
                checked={!off.has(a.id)}
                onCheckedChange={(v) => setOn([a.id], Boolean(v))}
              />
              <FieldLabel htmlFor={`allow-${a.id}`} className="font-normal">
                {a.what}
              </FieldLabel>
            </Field>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Asking() {
  const query = useMemo(() => new URLSearchParams(window.location.search), []);
  const request = useMemo(() => {
    const r: Record<string, string> = {};
    for (const n of REQUEST_PARAMS) {
      const v = query.get(n);
      if (v !== null) r[n] = v;
    }
    return r;
  }, [query]);
  const load = useLoad(
    () => getJson<Consent>(`/api/oauth/consent?${new URLSearchParams(request)}`),
    [request],
  );
  const [slug, setSlug] = useState<string | null>(null);
  const [roleChoice, setRoleChoice] = useState<Role | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (load.loading && !load.data)
    return (
      <div className="flex w-full flex-col gap-4">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (!load.data)
    return (
      <div className="flex w-full flex-col gap-4">
        <PageHeader title="This request cannot be followed" className="mb-0" />
        <Alert variant="destructive">
          <AlertDescription>
            {load.error instanceof ApiFailure ? load.error.message : "Something went wrong."} Go
            back to the app and start again. You are not sent back to it from here, because
            something about the request is not right.
          </AlertDescription>
        </Alert>
      </div>
    );

  const { client, kitchens } = load.data;
  const kitchen = kitchens.find((k) => k.slug === (slug ?? kitchens[0]?.slug));
  const role: Role | undefined =
    kitchen && roleChoice && kitchen.roles.includes(roleChoice) ? roleChoice : kitchen?.roles[0];
  const groups = role ? groupsFor(role) : [];

  const answer = async (decision: "allow" | "deny") => {
    setBusy(decision);
    setProblem(null);
    try {
      const done = await postJson<{ redirectTo: string }>("/api/oauth/consent", {
        decision,
        request,
        ...(decision === "allow" && kitchen && role
          ? {
              slug: kitchen.slug,
              role,
              permissions: groups
                .flatMap(([, l]) => l.map((a) => a.id))
                .filter((id) => !off.has(id)),
            }
          : {}),
      });
      window.location.assign(done.redirectTo);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Something went wrong. Try again.");
      setBusy(null);
    }
  };

  return (
    <div className="flex w-full flex-col gap-4">
      <PageHeader
        title={`Let ${client.name} use your kitchen?`}
        description={`“${client.name}” is the name the app gives itself; Alimentation has not checked it. Whatever you choose, you are sent back to ${client.redirectHost}.`}
        className="mb-0"
      />
      <Card className="overflow-clip">
        <CardHeader>
          <PlugZapIcon className="size-6 text-primary" aria-hidden="true" />
          <CardTitle>What it may do</CardTitle>
          <CardDescription>
            It acts as you, for what you leave ticked, and can always read what your role can read.
            Keys, connected apps, your account and deleting or moving the kitchen stay with you. You
            can take its access away under Your data.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {problem ? (
            <Alert variant="destructive">
              <AlertDescription>{problem}</AlertDescription>
            </Alert>
          ) : null}
          {kitchens.length === 0 || !kitchen || !role ? (
            <Alert>
              <AlertDescription>
                You are not in a kitchen that can be connected. Choose Deny to go back to the app.
              </AlertDescription>
            </Alert>
          ) : (
            <>
              <FieldSet>
                <FieldLegend variant="label">Kitchen</FieldLegend>
                <RadioGroup
                  value={kitchen.slug}
                  onValueChange={(v) => {
                    setSlug(String(v));
                    setRoleChoice(null);
                    setOff(new Set());
                  }}
                >
                  {kitchens.map((k) => (
                    <ChoiceCard
                      key={k.slug}
                      id={`kitchen-${k.slug}`}
                      value={k.slug}
                      title={k.name}
                      hint={`/w/${k.slug}`}
                    />
                  ))}
                </RadioGroup>
              </FieldSet>
              {kitchen.roles.length > 1 ? (
                <FieldSet>
                  <FieldLegend variant="label">Role it acts in</FieldLegend>
                  <RadioGroup
                    value={role}
                    onValueChange={(v) => {
                      setRoleChoice(v as Role);
                      setOff(new Set());
                    }}
                  >
                    {kitchen.roles.map((r) => (
                      <ChoiceCard
                        key={r}
                        id={`role-${r}`}
                        value={r}
                        title={ROLE_LABEL[r]}
                        hint={ROLE_HINT[r]}
                      />
                    ))}
                  </RadioGroup>
                </FieldSet>
              ) : null}
              <FieldSet>
                <FieldLegend variant="label">Untick what it should not do</FieldLegend>
                <div className="flex flex-col gap-2">
                  {groups.map(([area, list]) => (
                    <AreaChoice
                      key={area}
                      area={area}
                      list={list}
                      off={off}
                      setOn={(ids, on) =>
                        setOff((s) => {
                          const next = new Set(s);
                          for (const id of ids) {
                            if (on) next.delete(id);
                            else next.add(id);
                          }
                          return next;
                        })
                      }
                    />
                  ))}
                </div>
              </FieldSet>
            </>
          )}
        </CardContent>
        {/* Kept in view while the list is read: the answer is never four screens away. */}
        <CardFooter className="sticky bottom-0 z-10 flex-wrap gap-2 bg-card pb-[max(--spacing(4),env(safe-area-inset-bottom))]">
          <Button
            loading={busy === "allow"}
            loadingText="Allowing…"
            disabled={busy !== null || !kitchen || !role}
            onClick={() => void answer("allow")}
          >
            Allow
          </Button>
          <Button
            variant="outline"
            loading={busy === "deny"}
            loadingText="Denying…"
            disabled={busy !== null}
            onClick={() => void answer("deny")}
          >
            Deny
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}

/** Where an AI app sends a person to ask for a kitchen: sign-in comes first if they are not signed in. */
export function OAuthConsent() {
  return (
    <OutsideLayout width="max-w-xl">
      <SignedIn skeleton="form">
        <Asking />
      </SignedIn>
    </OutsideLayout>
  );
}
