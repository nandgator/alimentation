import {
  addDays,
  type CatalogueItemDto,
  type DietTag,
  type ItemKind,
  type Service,
} from "@alimentation/core";
import { PlusIcon, TriangleAlertIcon } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { Controller } from "react-hook-form";
import { z } from "zod";
import { api, getJson, postJson } from "@/api";
import {
  CountInput,
  type DataColumn,
  DataTable,
  EmptyState,
  FormField,
  StatusBadge,
  toast,
  useAppForm,
} from "@/components/app";
import { SOLID_DESTRUCTIVE } from "@/components/app/styles";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dropdown } from "@/components/ui/dropdown";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { inOrder, retiredBy, serviceNames, standing } from "../../../../catalogue.ts";
import { date, money } from "../../../../format.ts";
import { DEFAULT_NEW } from "../../../../plates.ts";
import { useWorkspace } from "../../context.tsx";
import { PlateForm } from "../PlateForm.tsx";
import {
  ABOUT_NAME,
  aboutName,
  CheckRow,
  FormModal,
  GroupField,
  LoadError,
  Section,
} from "../parts.tsx";
import { type RetirePlan, retirePlan, retireWords } from "../retirePlan.ts";
import { useLoad } from "../use-load.ts";

type Target =
  | { what: "service"; row: Service }
  | { what: "item"; row: CatalogueItemDto }
  | { what: "diet"; row: DietTag };

const pathOf = (t: Target) =>
  t.what === "service" ? "services" : t.what === "diet" ? "diets" : "catalogue";
const NAME_FIELD = { [ABOUT_NAME]: "name" } as const;

/** What a row's badge says, in words and not in colour alone. */
function Standing({ row, today }: { row: { archivedOn: string | null }; today: string }) {
  const s = standing({ archivedOn: row.archivedOn }, today);
  // In use is the usual state and needs no badge; only retiring and retired things are marked.
  if (s.state === "inUse") return null;
  if (s.state === "retiring")
    return <StatusBadge status="pending" label={`Retires ${date(s.on)}`} />;
  return <StatusBadge status="disabled" label={`Retired ${date(s.on)}`} />;
}

/** The buttons for the other things to do with a row, drawn in the footer of its edit form. They wait for a saved form. */
type Footer = (dirty: boolean) => ReactNode;

const nameRule = (max: number) =>
  z.string().trim().min(1, "Enter a name").max(max, `Use ${max} characters or fewer`);

/** A new service, such as lunch or dinner; or, given its row, that service with its name open to change. */
function ServiceForm({
  row,
  footer,
  onClose,
  onDone,
}: {
  row?: Service;
  footer?: Footer;
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const form = useAppForm(
    z.object({ name: z.string(), mode: z.enum(["everyone", "request"]) }).superRefine((v, ctx) => {
      if (row) {
        const r = nameRule(40).safeParse(v.name);
        if (!r.success)
          ctx.addIssue({ code: "custom", path: ["name"], message: r.error.issues[0]?.message });
        return;
      }
      const names = serviceNames(v.name);
      if (names.length === 0)
        ctx.addIssue({ code: "custom", path: ["name"], message: "Enter a name." });
      else if (names.some((n) => n.length > 40))
        ctx.addIssue({
          code: "custom",
          path: ["name"],
          message: "Keep each name to 40 characters or fewer.",
        });
    }),
    { name: row?.name ?? "", mode: row?.mode ?? ("everyone" as const) },
  );
  const count = serviceNames(form.watch("name")).length;
  return (
    <FormModal
      form={form}
      title={row ? `Edit ${row.name}` : count > 1 ? "Add services" : "Add a service"}
      description={
        row
          ? "The new name shows everywhere, in past months too. Bills do not change: they follow the service, not its name."
          : "A service is a time of day you serve, such as Breakfast, Lunch or Dinner. Everyone already in the kitchen takes it from the first of this month. You can change who takes what under People."
      }
      submitLabel={row ? "Save" : count > 1 ? `Add ${count} services` : "Add service"}
      busyLabel={row ? "Saving…" : "Adding…"}
      onClose={onClose}
      serverFields={NAME_FIELD}
      leading={footer?.(form.formState.isDirty)}
      onSubmit={async ({ name, mode }) => {
        if (row) {
          const next = name.trim();
          if (next !== row.name) {
            try {
              await api.patch(`${ws.api}/services/${row.id}`, { name: next });
            } catch (e) {
              throw aboutName(e);
            }
            toast.success(`Renamed to ${next}.`);
            onDone();
          }
          return;
        }
        const names = serviceNames(name);
        const added: string[] = [];
        for (const one of names) {
          try {
            await postJson(`${ws.api}/services`, { name: one, mode });
            added.push(one);
          } catch (e) {
            // The ones before it are made; the dialog stays open on the one that was refused, with the rest.
            if (added.length > 0) {
              toast.success(`${added.join(", ")} added.`);
              form.setValue("name", names.slice(added.length).join(", "), { shouldDirty: true });
              onDone();
            }
            throw aboutName(e);
          }
        }
        toast.success(`${added.join(", ")} added.`);
        onDone();
      }}
    >
      <FormField
        name="name"
        label="Name"
        description={
          row
            ? undefined
            : "For example Breakfast, Lunch or Dinner. To add several at once, separate them with commas: Breakfast, Lunch, Dinner."
        }
      >
        {(f) => <Input {...f} maxLength={row ? 40 : undefined} autoComplete="off" />}
      </FormField>
      <GroupField label="Who is counted">
        {(labelId) => (
          <RadioGroup
            aria-labelledby={labelId}
            className="grid gap-2 sm:grid-cols-2"
            disabled={row !== undefined}
            value={form.watch("mode")}
            onValueChange={(v) => form.setValue("mode", v as "everyone" | "request")}
          >
            <CheckKind
              value="everyone"
              title="All members"
              hint="Every member is counted on each day it is served, unless they skip."
            />
            <CheckKind
              value="request"
              title="Only on request"
              hint="Nobody is counted on a day unless they, the cook or you add them for that day."
            />
          </RadioGroup>
        )}
      </GroupField>
      <p className="text-sm text-muted-foreground">
        {row
          ? "This choice was fixed when the service was added."
          : "This choice cannot be changed later."}
      </p>
    </FormModal>
  );
}

/** What a kitchen in India most often names its diets; offered, never added for it. */
const DIET_SUGGESTIONS = ["Veg", "Non Veg", "Jain", "Egg"];

/** A new diet, such as Jain or Egg; or, given its row, that diet with its name open to change. */
function DietForm({
  row,
  have,
  footer,
  onClose,
  onDone,
}: {
  row?: DietTag;
  footer?: Footer;
  /** The names the kitchen already has, so a suggestion is not offered twice. */
  have: readonly string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const form = useAppForm(z.object({ name: nameRule(30) }), { name: row?.name ?? "" });
  const suggestions = DIET_SUGGESTIONS.filter(
    (n) => !have.some((h) => h.toLowerCase() === n.toLowerCase()),
  );
  return (
    <FormModal
      form={form}
      title={row ? `Edit ${row.name}` : "Add a diet"}
      description={
        row
          ? "The new name shows everywhere, in past months too."
          : "A diet such as Jain or Egg. Meals and dishes carry one, and each person has one, so a plate that offers a swap in their diet serves it without being asked."
      }
      submitLabel={row ? "Save" : "Add diet"}
      busyLabel={row ? "Saving…" : "Adding…"}
      onClose={onClose}
      serverFields={NAME_FIELD}
      leading={footer?.(form.formState.isDirty)}
      onSubmit={async ({ name }) => {
        if (row) {
          if (name.trim() === row.name) return;
          try {
            await api.patch(`${ws.api}/diets/${row.id}`, { name: name.trim() });
          } catch (e) {
            throw aboutName(e);
          }
          toast.success(`Renamed to ${name.trim()}.`);
          onDone();
          return;
        }
        try {
          await postJson(`${ws.api}/diets`, { name });
        } catch (e) {
          throw aboutName(e);
        }
        toast.success(`${name} added.`);
        onDone();
      }}
    >
      <FormField name="name" label="Name">
        {(f) => <Input {...f} maxLength={30} autoComplete="off" />}
      </FormField>
      {!row && suggestions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Suggestions">
          <span className="text-sm text-muted-foreground">Suggestions</span>
          {suggestions.map((n) => (
            <Button
              key={n}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => form.setValue("name", n, { shouldDirty: true, shouldValidate: true })}
            >
              {n}
            </Button>
          ))}
        </div>
      ) : null}
    </FormModal>
  );
}

/** The diet choice of an item form. Retired diets cannot be chosen. */
function DietField({ diets, optional }: { diets: readonly DietTag[]; optional?: boolean }) {
  return (
    <FormField name="dietId" label="Diet">
      {(f) => (
        <Dropdown {...f} className="w-full">
          <option value="" disabled={!optional}>
            {optional ? "No diet" : "Choose a diet"}
          </option>
          {diets.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Dropdown>
      )}
    </FormField>
  );
}

/** A kitchen with no diet yet asks for none: the first is added from Diets, and a meal can be given one later. */
const itemSchema = (needsDiet: boolean) =>
  z
    .object({
      kind: z.enum(["meal", "dish", "addon"]),
      name: nameRule(60),
      unit: z
        .string()
        .trim()
        .min(1, "Enter what it is counted in, such as plate")
        .max(20, "Use 20 characters or fewer"),
      maxQty: z.string(),
      fractions: z.boolean(),
      dietId: z.string(),
    })
    .superRefine((v, ctx) => {
      if (needsDiet && v.kind !== "addon" && !v.dietId)
        ctx.addIssue({ code: "custom", path: ["dietId"], message: "Choose a diet" });
      if (v.kind === "meal") return;
      const n = Number(v.maxQty);
      if (!/^\d+$/.test(v.maxQty) || n < 1 || n > 99)
        ctx.addIssue({
          code: "custom",
          path: ["maxQty"],
          message: "Enter a whole number from 1 to 99",
        });
    });

const KINDS: { value: ItemKind; title: string; hint: string; unit: string }[] = [
  {
    value: "meal",
    title: "Meal",
    hint: "An occasion on the menu, such as Lunch or Thali. Its plate says what it is made of",
    unit: DEFAULT_NEW.meal.unit,
  },
  {
    value: "dish",
    title: "Dish",
    hint: "Something on a plate, such as Curry. A person can swap it or have less",
    unit: DEFAULT_NEW.dish.unit,
  },
  {
    value: "addon",
    title: "Extra",
    hint: "Asked for on top, such as Roti",
    unit: DEFAULT_NEW.addon.unit,
  },
];

const kindWord = (k: ItemKind) => KINDS.find((x) => x.value === k)?.title ?? k;

/**
 * A new meal, dish or extra; or, given its row, that item with what can change open: its name, its diet, and whether
 * it is taken in parts. Its kind, unit and largest quantity are fixed once it is made, and are shown as they are.
 */
function ItemForm({
  row,
  diets,
  footer,
  onClose,
  onDone,
}: {
  row?: CatalogueItemDto;
  footer?: Footer;
  diets: readonly DietTag[];
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const form = useAppForm(itemSchema(diets.length > 0), {
    kind: row?.kind ?? "meal",
    name: row?.name ?? "",
    unit: row?.unit ?? DEFAULT_NEW.meal.unit,
    maxQty: String(row?.maxQty ?? DEFAULT_NEW.addon.maxQty),
    fractions: row?.fractions ?? false,
    dietId: row?.dietId ?? "",
  });
  const kind = form.watch("kind");
  return (
    <FormModal
      form={form}
      title={row ? `Edit ${row.name}` : "Add an item"}
      size="wide"
      description={
        row
          ? "Its kind, counted-in unit and largest quantity were fixed when it was added. The new name shows everywhere, in past months too; bills follow the item, not its name."
          : "Its kind, counted-in unit and largest quantity cannot be changed later. Its name can. A dish and a meal cannot share a name."
      }
      submitLabel={row ? "Save" : "Add item"}
      busyLabel={row ? "Saving…" : "Adding…"}
      onClose={onClose}
      serverFields={NAME_FIELD}
      leading={footer?.(form.formState.isDirty)}
      onSubmit={async (v) => {
        if (row) {
          const change: { name?: string; dietId?: string | null; fractions?: boolean } = {};
          if (v.name.trim() !== row.name) change.name = v.name.trim();
          if (v.dietId !== (row.dietId ?? "")) change.dietId = v.dietId || null;
          if (row.kind !== "meal" && v.fractions !== row.fractions) change.fractions = v.fractions;
          if (Object.keys(change).length === 0) return;
          try {
            await api.patch(`${ws.api}/catalogue/${row.id}`, change);
          } catch (e) {
            throw aboutName(e);
          }
          toast.success(`${v.name.trim()} saved.`);
          onDone();
          return;
        }
        try {
          await postJson(`${ws.api}/catalogue`, {
            kind: v.kind,
            name: v.name,
            unit: v.unit,
            maxQty: v.kind === "meal" ? DEFAULT_NEW.meal.maxQty : Number(v.maxQty),
            fractions: v.kind !== "meal" && v.fractions,
            ...(v.dietId ? { dietId: v.dietId } : {}),
          });
        } catch (e) {
          throw aboutName(e);
        }
        toast.success(`${v.name} added.`);
        onDone();
      }}
    >
      <GroupField label="Kind">
        {(labelId) => (
          <RadioGroup
            aria-labelledby={labelId}
            className="grid gap-2 sm:grid-cols-3"
            disabled={row !== undefined}
            value={kind}
            onValueChange={(v) => {
              const next = v as ItemKind;
              const was = KINDS.find((k) => k.value === kind);
              form.setValue("kind", next);
              // A unit nobody has changed follows the kind: plates for a meal, bowls for a dish, pieces for an extra.
              if (form.getValues("unit") === was?.unit)
                form.setValue("unit", KINDS.find((k) => k.value === next)?.unit ?? "plate");
              form.setValue("maxQty", String(DEFAULT_NEW[next].maxQty));
            }}
          >
            {KINDS.map((k) => (
              <CheckKind
                key={k.value}
                value={k.value}
                title={k.title}
                hint={k.hint}
                disabled={row !== undefined}
              />
            ))}
          </RadioGroup>
        )}
      </GroupField>
      <FormField name="name" label="Name">
        {(f) => <Input {...f} maxLength={60} autoComplete="off" />}
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField name="unit" label="Counted in" description="For example plate, piece or cup.">
          {(f) => <Input {...f} maxLength={20} autoComplete="off" disabled={row !== undefined} />}
        </FormField>
        {kind !== "meal" ? (
          <FormField
            name="maxQty"
            label="Most at a time"
            description={
              kind === "dish"
                ? "The most one plate may hold, from 1 to 99."
                : "The most one entry may ask for, from 1 to 99."
            }
          >
            {(f) => <CountInput {...f} maxLength={2} disabled={row !== undefined} />}
          </FormField>
        ) : null}
        {diets.length > 0 ? <DietField diets={diets} optional={kind === "addon"} /> : null}
      </div>
      {kind !== "meal" ? (
        <Controller
          control={form.control}
          name="fractions"
          render={({ field }) => (
            <Field orientation="horizontal">
              <Switch
                id="item-fractions"
                checked={field.value}
                onCheckedChange={(on) => field.onChange(on)}
              />
              <FieldContent>
                <FieldLabel htmlFor="item-fractions" className="font-normal">
                  Can be taken in parts
                </FieldLabel>
                <FieldDescription>
                  Half a plate, a quarter of a cup. Off: only whole numbers. You can turn it on
                  later; once something is recorded in parts it cannot go back.
                </FieldDescription>
              </FieldContent>
            </Field>
          )}
        />
      ) : null}
    </FormModal>
  );
}

/** One radio choice drawn as a row you can press anywhere on. */
function CheckKind({
  value,
  title,
  hint,
  disabled,
}: {
  value: string;
  title: string;
  hint: string;
  disabled?: boolean;
}) {
  const id = `kind-${value}`;
  return (
    <label
      htmlFor={id}
      className="flex h-full cursor-pointer items-start gap-3 has-data-disabled:cursor-not-allowed has-data-disabled:opacity-60 rounded-lg border p-2.5 has-data-checked:border-primary/40 has-data-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
    >
      <RadioGroupItem id={id} value={value} disabled={disabled} />
      <FieldContent>
        <FieldTitle>{title}</FieldTitle>
        <FieldDescription>{hint}</FieldDescription>
      </FieldContent>
    </label>
  );
}

/**
 * Retiring is permanent, so it is the ladder's middle rung and asks (FRM-01): the title names the thing, a box is
 * ticked to say the name stays taken, the destructive button is red and on the right, and "Keep it" has the focus.
 * A dish that is still on a plate cannot be retired until it is taken off: the dialog lists each plate (and the
 * regular changes that name it), takes it off from the date the plan gives, one at a time, and says why when one
 * will not go (a closed month, a plate that has begun).
 */
function Retire({
  target,
  onClose,
  onDone,
}: {
  target: Target;
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [why, setWhy] = useState<Record<string, string>>({});
  const keep = useRef<HTMLButtonElement>(null);
  const name = target.row.name;
  const plan: RetirePlan | null = useMemo(
    () =>
      target.what === "item" && target.row.kind === "dish"
        ? retirePlan(
            target.row.id,
            { plates: boot.plates, catalogue: boot.catalogue, standing: boot.standing },
            boot.today,
          )
        : null,
    [target, boot.plates, boot.catalogue, boot.standing, boot.today],
  );
  const steps = [
    ...(plan?.plates ?? []).map((p, i) => ({
      key: `plate-${i}`,
      label: `${p.meal?.name ?? "A meal"}, from ${date(p.body.effectiveFrom)}`,
      run: () => postJson(`${ws.api}/plates`, p.body),
    })),
    ...(plan?.standing ?? []).map((c) => ({
      key: `standing-${c.change.id}`,
      label: `${ws.nameOf(c.change.personId)}'s regular change`,
      run: () =>
        c.remove
          ? api.del(`${ws.api}/standing/${c.change.id}`)
          : api.patch(`${ws.api}/standing/${c.change.id}`, {
              to: addDays(plan?.from ?? boot.today, -1),
            }),
    })),
  ];
  const left = steps.filter((x) => !done.has(x.key));
  const words = plan ? retireWords(name, plan) : null;
  const later = plan !== null && plan.from !== boot.today;

  /** Runs one step. A refusal is kept against its row, in the server's words. */
  const take = async (step: (typeof steps)[number]): Promise<boolean> => {
    try {
      await step.run();
      setDone((d) => new Set(d).add(step.key));
      setWhy(({ [step.key]: _gone, ...rest }) => rest);
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "That did not work. Try again.";
      setWhy((w) => ({ ...w, [step.key]: message }));
      return false;
    }
  };

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <AlertDialogContent initialFocus={keep}>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-background text-destructive ring-1 ring-destructive/40">
            <TriangleAlertIcon aria-hidden="true" />
          </AlertDialogMedia>
          <AlertDialogTitle>Retire {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            It stops being offered from today. Past months, bills and history keep it. This cannot
            be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {words && steps.length > 0 ? (
          <div className="flex flex-col gap-2 text-sm">
            {words.plates ? <p>{words.plates}</p> : null}
            {words.standing ? <p>{words.standing}</p> : null}
            <ul className="flex flex-col gap-2" aria-label={`Where ${name} is used`}>
              {steps.map((x) => (
                <li key={x.key} className="flex flex-col gap-1 rounded-lg border p-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span>{x.label}</span>
                    {done.has(x.key) ? (
                      <StatusBadge status="confirmed" label="Taken off" />
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || !ws.writable}
                        onClick={async () => {
                          setBusy(true);
                          await take(x);
                          setBusy(false);
                        }}
                      >
                        Take off from {date(plan?.from ?? boot.today)}
                      </Button>
                    )}
                  </div>
                  {why[x.key] ? (
                    <p role="alert" className="text-destructive">
                      {why[x.key]}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
            {later ? (
              <p className="text-muted-foreground">
                A plate already starts today, so {name} comes off from tomorrow. Retire it then.
              </p>
            ) : null}
          </div>
        ) : null}
        {!later || left.length === 0 ? (
          <CheckRow checked={ack} onChange={setAck} title="I understand this name stays taken" />
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel ref={keep} disabled={busy}>
            {later && left.length === 0 ? "Close" : "Keep it"}
          </AlertDialogCancel>
          {later && left.length === 0 ? null : (
            <AlertDialogAction
              variant="destructive"
              className={SOLID_DESTRUCTIVE}
              disabled={!ack && !(later && left.length > 0)}
              loading={busy}
              loadingText="Retiring…"
              onClick={async (e) => {
                // Stay open until the server has answered, so a refusal can be read here.
                e.preventDefault();
                setBusy(true);
                setError(null);
                for (const step of left)
                  if (!(await take(step))) {
                    setError(
                      "It is still on a plate. Take it off where it is listed, then retire it.",
                    );
                    setBusy(false);
                    onDone();
                    return;
                  }
                if (later) {
                  toast.success(`${name} comes off from tomorrow. Retire it then.`);
                  onDone();
                  setBusy(false);
                  return;
                }
                try {
                  await api.patch(`${ws.api}/${pathOf(target)}/${target.row.id}`, {
                    archived: true,
                  });
                  toast.success(`${name} retired.`);
                  onDone();
                  onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "That did not work. Try again.");
                  setBusy(false);
                }
              }}
            >
              {later
                ? `Take ${name} off`
                : left.length > 0
                  ? `Take off and retire ${name}`
                  : `Retire ${name}`}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * What the kitchen serves: its services and its items. Items are meals and add-ons; both can be renamed and
 * retired, and neither is ever deleted, so a past bill can always name what it was for.
 */
export function ItemsTab() {
  const ws = useWorkspace();
  const { boot } = ws;
  const items = useLoad(() => getJson<CatalogueItemDto[]>(`${ws.api}/catalogue`), ws.api);
  const [adding, setAdding] = useState<"service" | "item" | "diet" | null>(null);
  const [edit, setEdit] = useState<Target | null>(null);
  // A retired service or item (or one about to be) comes back as it was: the name is reserved for it, so this is the
  // way to use it again.
  const bringBack = async (target: Target) => {
    try {
      await api.patch(`${ws.api}/${pathOf(target)}/${target.row.id}`, { restore: true });
      toast.success(`${target.row.name} is back.`);
      done();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not save.");
    }
  };
  // A diet stays on what carries it, so retiring one is quiet and can be undone with Bring back.
  const retireDiet = async (d: DietTag) => {
    try {
      await api.patch(`${ws.api}/diets/${d.id}`, { archived: true });
      toast.success(`${d.name} retired.`);
      done();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not save.");
    }
  };
  const [retire, setRetire] = useState<Target | null>(null);
  const [plate, setPlate] = useState<CatalogueItemDto | null>(null);
  const all = items.data ?? (boot.catalogue as CatalogueItemDto[]);
  const services = inOrder(boot.services);
  const diets = [...boot.diets].sort((a, b) => a.position - b.position);
  const liveDiets = diets.filter((d) => !retiredBy(d, boot.today));
  const dietName = (id: string | null | undefined) => diets.find((d) => d.id === id)?.name ?? "";
  const liveServices = services.filter((s) => !retiredBy(s, boot.today));
  const done = () => {
    items.reload();
  };

  const priceOf = (i: CatalogueItemDto) => {
    if (!ws.money) return null;
    const base = i.prices?.find((p) => p.serviceId === null);
    return base ? money(base.amount, { fixed: true }) : i.prices ? "Not priced" : null;
  };
  const kindOf = (i: CatalogueItemDto) => kindWord(i.kind);

  const itemColumns: DataColumn<CatalogueItemDto>[] = [
    {
      id: "name",
      header: "Name",
      cell: (i) => i.name,
      sort: (i) => i.name,
      search: (i) => i.name,
    },
    {
      id: "kind",
      header: "Type",
      cell: kindOf,
      sort: kindOf,
      facet: { label: "Type", value: kindOf },
    },
    {
      id: "diet",
      header: "Diet",
      cell: (i) => dietName(i.dietId),
      sort: (i) => dietName(i.dietId),
      facet: { label: "Diet", value: (i) => dietName(i.dietId) || "None" },
    },
    {
      id: "unit",
      header: "Counted in",
      cell: (i) => (i.fractions ? `${i.unit} · in parts` : i.unit),
      search: (i) => i.unit,
    },
    {
      id: "max",
      header: "Most at a time",
      align: "end",
      cell: (i) => (i.kind === "meal" ? "" : i.maxQty),
      sort: (i) => (i.kind === "meal" ? null : i.maxQty),
    },
    ...(ws.money
      ? [
          {
            id: "price",
            header: "Price",
            align: "end" as const,
            cell: (i: CatalogueItemDto) => priceOf(i) ?? "",
          },
        ]
      : []),
    { id: "status", header: "Status", cell: (i) => <Standing row={i} today={boot.today} /> },
  ];

  const serviceColumns: DataColumn<Service>[] = [
    { id: "name", header: "Name", cell: (s) => s.name, sort: (s) => s.name },
    {
      id: "counts",
      header: "Counted",
      cell: (s) => (s.mode === "request" ? "Only on request" : "All members"),
    },
    { id: "status", header: "Status", cell: (s) => <Standing row={s} today={boot.today} /> },
  ];

  const dietColumns: DataColumn<DietTag>[] = [
    { id: "name", header: "Name", cell: (d) => d.name, sort: (d) => d.name },
    { id: "status", header: "Status", cell: (d) => <Standing row={d} today={boot.today} /> },
  ];

  /** What else can be done with a row, as buttons in its edit form: they wait until what was typed is saved or dropped. */
  const footerOf =
    (t: Target, canRetire: boolean): Footer =>
    (dirty) => (
      <>
        {t.what === "item" && t.row.kind === "meal" && t.row.archivedOn === null ? (
          <Button
            type="button"
            variant="outline"
            disabled={!ws.writable || dirty}
            onClick={() => {
              setEdit(null);
              setPlate(t.row);
            }}
          >
            Plate…
          </Button>
        ) : null}
        {t.row.archivedOn !== null ? (
          <Button
            type="button"
            variant="outline"
            disabled={!ws.writable || dirty}
            onClick={() => {
              setEdit(null);
              void bringBack(t);
            }}
          >
            Bring back
          </Button>
        ) : null}
        {canRetire ? (
          <Button
            type="button"
            variant="outline"
            className="text-destructive"
            disabled={!ws.writable || dirty}
            onClick={() => {
              setEdit(null);
              if (t.what === "diet") void retireDiet(t.row);
              else setRetire(t);
            }}
          >
            {t.what === "diet" ? "Retire" : "Retire…"}
          </Button>
        ) : null}
      </>
    );
  const canRetireRow = (t: Target) =>
    t.row.archivedOn === null && (t.what !== "diet" || liveDiets.length > 1);

  const actions = (target: (row: never) => Target, canRetire: (row: never) => boolean) =>
    ((row: never) => (
      <>
        {target(row).what === "item" && (target(row).row as CatalogueItemDto).kind === "meal" ? (
          <DropdownMenuItem
            disabled={!ws.writable || !canRetire(row)}
            onClick={() => setPlate(target(row).row as CatalogueItemDto)}
          >
            Plate…
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem disabled={!ws.writable} onClick={() => setEdit(target(row))}>
          Edit…
        </DropdownMenuItem>
        {target(row).row.archivedOn !== null ? (
          <DropdownMenuItem disabled={!ws.writable} onClick={() => void bringBack(target(row))}>
            Bring back
          </DropdownMenuItem>
        ) : null}
        {canRetire(row) && target(row).what === "diet" ? (
          <DropdownMenuItem
            disabled={!ws.writable}
            onClick={() => void retireDiet(target(row).row as DietTag)}
          >
            Retire
          </DropdownMenuItem>
        ) : canRetire(row) ? (
          <DropdownMenuItem
            variant="destructive"
            disabled={!ws.writable}
            onClick={() => setRetire(target(row))}
          >
            Retire…
          </DropdownMenuItem>
        ) : null}
      </>
    )) as never;

  return (
    <div className="flex flex-col gap-8">
      <LoadError error={items.error} onRetry={items.reload} />
      <Section
        title="What you serve"
        description={
          ws.money
            ? "Meals, the dishes on their plates, and extras. The menu puts meals on days; prices come after."
            : "Meals, the dishes on their plates, and extras. The menu puts meals on days."
        }
        actions={
          <Button
            type="button"
            disabled={!ws.writable}
            onClick={() => setAdding("item")}
            icon={<PlusIcon />}
          >
            Add an item
          </Button>
        }
      >
        <DataTable
          data={all}
          columns={itemColumns}
          getRowId={(i) => i.id}
          caption="Meals and add-ons"
          noun={{ one: "item", other: "items" }}
          searchLabel="Search items"
          rowLabel={(i) => i.name}
          rowActions={actions(
            (i: CatalogueItemDto) => ({ what: "item", row: i }),
            (i: CatalogueItemDto) => i.archivedOn === null,
          )}
          mobile={{
            title: (i) => i.name,
            description: (i) =>
              [kindOf(i), i.fractions ? `${i.unit} · in parts` : i.unit, priceOf(i)]
                .filter((x) => x !== null && x !== "")
                .join(" · "),
            trailing: (i) => <Standing row={i} today={boot.today} />,
          }}
          empty={
            <EmptyState
              title="Nothing to serve yet"
              description="Choose Add an item: a meal such as Lunch, the dishes on its plate, and extras such as roti. The menu puts meals on days."
            />
          }
        />
      </Section>

      <Section
        title={liveServices.length > 1 ? "Services" : "Service"}
        description="The times of day the kitchen serves."
        actions={
          <Button
            type="button"
            disabled={!ws.writable}
            onClick={() => setAdding("service")}
            icon={<PlusIcon />}
          >
            Add a service
          </Button>
        }
      >
        <DataTable
          data={services}
          columns={serviceColumns}
          getRowId={(s) => s.id}
          caption="Services"
          noun={{ one: "service", other: "services" }}
          searchable={false}
          rowLabel={(s) => s.name}
          rowActions={actions(
            (s: Service) => ({ what: "service", row: s }),
            (s: Service) => s.archivedOn === null,
          )}
          mobile={{
            title: (s) => s.name,
            trailing: (s) => <Standing row={s} today={boot.today} />,
          }}
          empty={
            <EmptyState
              title="No service yet"
              description="A service is a time of day you serve, such as Lunch. Choose Add a service, then add the meals."
            />
          }
        />
      </Section>

      <Section
        title="Diets"
        description="Meals and dishes carry one, and each person has one. Where a plate offers a swap in a person's diet, they are served it without asking."
        actions={
          <Button
            type="button"
            disabled={!ws.writable}
            onClick={() => setAdding("diet")}
            icon={<PlusIcon />}
          >
            Add a diet
          </Button>
        }
      >
        <DataTable
          data={diets}
          columns={dietColumns}
          getRowId={(d) => d.id}
          caption="Diets"
          noun={{ one: "diet", other: "diets" }}
          searchable={false}
          rowLabel={(d) => d.name}
          rowActions={actions(
            (d: DietTag) => ({ what: "diet", row: d }),
            (d: DietTag) => d.archivedOn === null && liveDiets.length > 1,
          )}
          mobile={{
            title: (d) => d.name,
            trailing: (d) => <Standing row={d} today={boot.today} />,
          }}
          empty={
            <EmptyState
              title="No diet yet"
              description="Add the diets you cook for, such as Veg and Non Veg. Meals and dishes can carry one, and so can each person. Until then nothing asks for one."
            />
          }
        />
      </Section>

      {adding === "diet" ? (
        <DietForm have={diets.map((d) => d.name)} onClose={() => setAdding(null)} onDone={done} />
      ) : null}
      {adding === "service" ? <ServiceForm onClose={() => setAdding(null)} onDone={done} /> : null}
      {adding === "item" ? (
        <ItemForm diets={liveDiets} onClose={() => setAdding(null)} onDone={done} />
      ) : null}
      {edit?.what === "service" ? (
        <ServiceForm
          key={edit.row.id}
          row={edit.row}
          footer={footerOf(edit, canRetireRow(edit))}
          onClose={() => setEdit(null)}
          onDone={done}
        />
      ) : null}
      {edit?.what === "diet" ? (
        <DietForm
          key={edit.row.id}
          row={edit.row}
          have={[]}
          footer={footerOf(edit, canRetireRow(edit))}
          onClose={() => setEdit(null)}
          onDone={done}
        />
      ) : null}
      {edit?.what === "item" ? (
        <ItemForm
          key={edit.row.id}
          row={edit.row}
          diets={liveDiets}
          footer={footerOf(edit, canRetireRow(edit))}
          onClose={() => setEdit(null)}
          onDone={done}
        />
      ) : null}
      {plate ? (
        <PlateForm
          key={plate.id}
          meal={plate}
          onClose={() => setPlate(null)}
          onDone={() => setPlate(null)}
        />
      ) : null}
      {retire ? (
        <Retire key={retire.row.id} target={retire} onClose={() => setRetire(null)} onDone={done} />
      ) : null}
    </div>
  );
}
