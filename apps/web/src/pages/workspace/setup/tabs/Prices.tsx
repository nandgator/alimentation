import {
  type MenuVersion,
  maxOf,
  type PlatePricing,
  PORTIONS,
  type RateCard,
} from "@alimentation/core";
import { PlusIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { z } from "zod";
import { api, getJson, postJson } from "@/api";
import {
  ConfirmAction,
  DateField,
  EmptyState,
  FormField,
  Money,
  MoneyInput,
  PageSkeleton,
  toast,
  useAppForm,
} from "@/components/app";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/ui/item";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsNarrow } from "@/hooks/use-media-query";
import { itemName, serviceName } from "../../../../catalogue.ts";
import { date } from "../../../../format.ts";
import {
  cardGroups,
  earliestRateCard,
  fieldsFrom,
  itemsToPrice,
  type PriceFacts,
  type PriceFields,
  type PriceGroup,
  priceBody,
  pricedSpecials,
  priceGroups,
  priceProblems,
  servicesOffering,
} from "../../../../priceForm.ts";
import { useWorkspace } from "../../context.tsx";
import { ABOUT_DATE, aboutDate, FormModal, LoadError, Section } from "../parts.tsx";
import { useLoad } from "../use-load.ts";

type Values = Required<PriceFields> & { from: string; note: string };

/** How a meal's price is made up, in a few words under its name. */
const PRICING_WORDS: Record<PlatePricing, string> = {
  plate: "One price for the plate. A dish is charged only when someone changes it.",
  sum: "The dishes add up to the price of the meal.",
};

/** What a group of prices is called, with how its meal is priced when it is a meal. */
function GroupHead({ group }: { group: PriceGroup }) {
  return (
    <div className="flex flex-col gap-0.5">
      <h3 className="font-medium">{group.title}</h3>
      {group.pricing ? (
        <p className="text-sm text-muted-foreground">{PRICING_WORDS[group.pricing]}</p>
      ) : null}
    </div>
  );
}

/**
 * Prices from a date, one line for each item the menus offer. Where a kitchen has several services, an item
 * can cost something else in one of them; a kitchen with one never sees that.
 */
function PricesForm({
  last,
  replacing,
  menus,
  onClose,
  onDone,
}: {
  last: RateCard | null;
  /** Prices that have not begun, changed: what is saved takes their place. */
  replacing?: RateCard;
  menus: readonly MenuVersion[];
  onClose: () => void;
  onDone: () => void;
}) {
  const ws = useWorkspace();
  const { boot } = ws;
  const initial = useRef<Values>(
    replacing
      ? { ...fieldsFrom(replacing), from: replacing.effectiveFrom, note: replacing.note ?? "" }
      : { ...fieldsFrom(last), from: boot.today, note: "" },
  );
  // The items to price follow the date, so the schema reads them as they are when the form is checked.
  const itemsNow = useRef<ReturnType<typeof itemsToPrice>>([]);
  const schema = useMemo(
    () =>
      z
        .object({
          from: z.string().min(1, "Choose the date these prices start"),
          // A field nobody typed in is undefined, not empty: it is read as empty.
          base: z.record(
            z.string(),
            z
              .string()
              .optional()
              .transform((t) => t ?? ""),
          ),
          override: z.record(
            z.string(),
            z.record(
              z.string(),
              z
                .string()
                .optional()
                .transform((t) => t ?? ""),
            ),
          ),
          portion: z.record(
            z.string(),
            z.record(
              z.string(),
              z
                .string()
                .optional()
                .transform((t) => t ?? ""),
            ),
          ),
          fee: z.string(),
          note: z.string().max(500, "Use 500 characters or fewer"),
        })
        .superRefine((v, ctx) => {
          for (const p of priceProblems(itemsNow.current, v))
            ctx.addIssue({ code: "custom", path: p.path.split("."), message: p.message });
        }),
    [],
  );
  const form = useAppForm(schema, initial.current);
  const from = form.watch("from");
  const note = form.watch("note");
  const facts: PriceFacts = {
    menus,
    plates: boot.plates,
    specials: boot.specials,
    catalogue: boot.catalogue,
  };
  const items = itemsToPrice(facts, from);
  const groups = priceGroups(facts, from);
  itemsNow.current = items;
  const several =
    boot.services.filter((s) => s.archivedOn === null || s.archivedOn > from).length >= 2;
  return (
    <FormModal
      form={form}
      title={
        replacing ? `Change the prices from ${date(replacing.effectiveFrom)}` : "Change prices"
      }
      description={
        replacing
          ? "These prices have not begun, so nothing was billed by them yet. What you save takes their place."
          : "Prices in force are never changed after the fact: new prices apply from their date, and earlier bills keep theirs."
      }
      submitLabel="Save prices"
      busyLabel="Saving…"
      onClose={onClose}
      serverFields={{ [ABOUT_DATE]: "from" }}
      onSubmit={async (v) => {
        const body = priceBody(
          items,
          v,
          (id) => itemName(boot, id),
          (id) => serviceName(boot, id),
        );
        if (!body.ok) throw new Error(body.message);
        const card = {
          effectiveFrom: v.from,
          prices: body.prices,
          monthlyFee: body.monthlyFee,
          note: v.note.trim() || null,
        };
        try {
          if (replacing) await api.put(`${ws.api}/rate-cards/${replacing.id}`, card);
          else await postJson(`${ws.api}/rate-cards`, card);
        } catch (e) {
          throw aboutDate(e);
        }
        toast.success(`Prices saved from ${date(v.from)}.`);
        onDone();
      }}
    >
      <FormField name="from" label="Applies from">
        {(f) => (
          <DateField
            id={f.id}
            aria-invalid={f["aria-invalid"]}
            aria-describedby={f["aria-describedby"]}
            value={f.value}
            onChange={f.onChange}
            onBlur={f.onBlur}
            presets={false}
            today={boot.today}
            min={earliestRateCard(boot.policy?.rateCards?.backdating, boot.today) ?? undefined}
            label="Prices apply from"
          />
        )}
      </FormField>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing is on the menu yet, so there is nothing to price. Make the menu first.
        </p>
      ) : null}
      {groups.map((g) => (
        <div key={g.key} className="flex flex-col gap-3">
          <GroupHead group={g} />
          {g.rows.map(({ item: it, note: how }) => {
            const where = several ? servicesOffering(facts, it.id, from) : [];
            return (
              <div key={it.id} className="flex flex-col gap-2">
                <FormField
                  name={`base.${it.id}`}
                  label={`${it.name}, per ${it.unit}`}
                  description={how ?? undefined}
                >
                  {(f) => <MoneyInput {...f} value={f.value ?? ""} />}
                </FormField>
                {it.fractions ? (
                  <Collapsible>
                    <CollapsibleTrigger
                      render={<Button type="button" variant="link" size="sm" className="px-0" />}
                    >
                      Fixed price for a portion
                    </CollapsibleTrigger>
                    <CollapsibleContent className="mt-2 flex flex-col gap-4 border-l-2 pl-3">
                      {PORTIONS.filter((p) => p.qty <= maxOf(it)).map((p) => (
                        <FormField
                          key={p.qty}
                          name={`portion.${it.id}.${p.qty}`}
                          label={`${p.label} ${it.name}`}
                          description="Leave empty for the price above times the portion."
                        >
                          {(f) => <MoneyInput {...f} value={f.value ?? ""} />}
                        </FormField>
                      ))}
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}
                {where.length > 1 ? (
                  <Collapsible>
                    <CollapsibleTrigger
                      render={<Button type="button" variant="link" size="sm" className="px-0" />}
                    >
                      Different price in a service
                    </CollapsibleTrigger>
                    <CollapsibleContent className="mt-2 flex flex-col gap-4 border-l-2 pl-3">
                      {where.map((sv) => (
                        <FormField
                          key={sv}
                          name={`override.${it.id}.${sv}`}
                          label={`${it.name} in ${serviceName(boot, sv)}`}
                          description="Leave empty for the price above."
                        >
                          {(f) => <MoneyInput {...f} value={f.value ?? ""} />}
                        </FormField>
                      ))}
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
      <FormField
        name="fee"
        label="Monthly fee"
        description="Charged once a month when the rules say so. Enter 0 for none."
      >
        {(f) => <MoneyInput {...f} />}
      </FormField>
      <FormField
        name="note"
        label="Note (optional)"
        description={`${note.length} of 500 characters`}
      >
        {(f) => <Input {...f} maxLength={500} autoComplete="off" />}
      </FormField>
    </FormModal>
  );
}

/** One rate card: what each item costs grouped by meal, and the monthly fee. */
function CardView({ card }: { card: RateCard }) {
  const { boot } = useWorkspace();
  const narrow = useIsNarrow();
  const several = boot.services.length >= 2;
  const where = (serviceId: string | null) =>
    several ? (serviceId ? serviceName(boot, serviceId) : "Every service") : null;
  const groups = cardGroups(card, boot);
  const lines = (itemId: string) => card.prices.filter((l) => l.itemId === itemId);
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <div key={g.key} className="flex flex-col gap-2">
          <GroupHead group={g} />
          {narrow ? (
            <ItemGroup
              className="gap-2"
              aria-label={`${g.title}, prices from ${date(card.effectiveFrom)}`}
            >
              {g.rows.flatMap((r) =>
                lines(r.item.id).map((l) => (
                  <Item
                    key={`${l.itemId}-${l.serviceId}`}
                    variant="outline"
                    size="sm"
                    role="listitem"
                  >
                    <ItemContent>
                      <ItemTitle>{r.item.name}</ItemTitle>
                      {where(l.serviceId) ? (
                        <ItemDescription>{where(l.serviceId)}</ItemDescription>
                      ) : null}
                    </ItemContent>
                    <Money paise={l.amount} fraction />
                  </Item>
                )),
              )}
            </ItemGroup>
          ) : (
            <div className="rounded-xl border">
              <Table aria-label={`${g.title}, prices from ${date(card.effectiveFrom)}`}>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    {several ? <TableHead>In</TableHead> : null}
                    <TableHead className="text-right">Price</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {g.rows.flatMap((r) =>
                    lines(r.item.id).map((l) => (
                      <TableRow key={`${l.itemId}-${l.serviceId}`}>
                        <TableCell>{r.item.name}</TableCell>
                        {several ? <TableCell>{where(l.serviceId)}</TableCell> : null}
                        <TableCell className="text-right">
                          <Money paise={l.amount} fraction />
                        </TableCell>
                      </TableRow>
                    )),
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      ))}
      <p className="text-sm">
        Monthly fee: <Money paise={card.monthlyFee} fraction />
      </p>
      {card.note ? <p className="text-sm text-muted-foreground">{card.note}</p> : null}
    </div>
  );
}

/** Specials that carry a price of their own: read here, changed on the special (not part of a rate card). */
function SpecialPrices() {
  const { boot } = useWorkspace();
  const list = pricedSpecials(boot.specials, boot.today);
  if (list.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-medium">Specials with their own price</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {list.map((sp) => (
          <li key={sp.id} className="flex items-center justify-between gap-3">
            <span>
              {itemName(boot, sp.mealId)}, {date(sp.date)}
            </span>
            <Money paise={sp.amount ?? 0} fraction />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The prices of a kitchen that tracks money, newest first. */
export function PricesTab() {
  const ws = useWorkspace();
  const cards = useLoad(() => getJson<RateCard[]>(`${ws.api}/rate-cards`), ws.api);
  const menus = useLoad(() => getJson<MenuVersion[]>(`${ws.api}/menus`), ws.api);
  const [open, setOpen] = useState<{ replacing?: RateCard } | null>(null);
  const list = [...(cards.data ?? [])].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  const newest = list[0];
  // Prices still ahead can be changed or taken back; the ones in force, and those before, are history.
  const ahead = list.filter((c) => c.effectiveFrom > ws.boot.today).reverse();
  const [current, ...older] = list.filter((c) => c.effectiveFrom <= ws.boot.today);
  const remove = async (c: RateCard) => {
    await api.del(`${ws.api}/rate-cards/${c.id}`);
    toast.success(`The prices from ${date(c.effectiveFrom)} are taken back.`);
    cards.reload();
  };
  return (
    <div className="flex flex-col gap-4">
      <LoadError
        error={cards.error ?? menus.error}
        onRetry={() => {
          cards.reload();
          menus.reload();
        }}
      />
      <Section
        title="Prices"
        description="What each meal and extra costs. What is served is on the menu."
        // The one button stays where it is, with prices or without. Nothing to price yet: it waits for a menu.
        actions={
          <Button
            type="button"
            disabled={!ws.writable || !menus.data || menus.data.length === 0}
            onClick={() => setOpen({})}
            icon={<PlusIcon />}
          >
            Change prices
          </Button>
        }
      >
        <PageSkeleton loading={cards.loading && !cards.data} variant="table">
          {list.length === 0 ? (
            <EmptyState
              title="No prices yet"
              description={
                menus.data && menus.data.length === 0
                  ? "Prices come after the menu, which says which items need one."
                  : "Choose Change prices to start billing. The menu says which items need one."
              }
              action={
                menus.data && menus.data.length === 0 ? (
                  <Button render={<Link href={`${ws.base}/setup/menu`} />} nativeButton={false}>
                    Go to Menu
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="flex flex-col gap-4">
              {ahead.map((c) => (
                <div key={c.id} className="flex flex-col gap-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 font-medium">
                      From {date(c.effectiveFrom)}
                      <Badge variant="outline">Not begun</Badge>
                    </h3>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!ws.writable}
                        onClick={() => setOpen({ replacing: c })}
                      >
                        Edit
                      </Button>
                      <ConfirmAction
                        level="confirm"
                        title={`Take back the prices from ${date(c.effectiveFrom)}?`}
                        description={
                          current
                            ? `The prices from ${date(current.effectiveFrom)} go on in their place.`
                            : "Nothing is billed until there are prices again."
                        }
                        confirmLabel="Take back"
                        onConfirm={() => remove(c)}
                        trigger={
                          <Button type="button" variant="outline" size="sm" disabled={!ws.writable}>
                            Remove
                          </Button>
                        }
                      />
                    </div>
                  </div>
                  <CardView card={c} />
                </div>
              ))}
              {current ? (
                <div className="flex flex-col gap-3">
                  <h3 className="font-medium">In force since {date(current.effectiveFrom)}</h3>
                  <CardView card={current} />
                </div>
              ) : null}
              {older.length > 0 ? (
                <Accordion className="rounded-lg border px-3">
                  {older.map((c) => (
                    <AccordionItem key={c.id} value={c.id}>
                      <AccordionTrigger>Earlier: from {date(c.effectiveFrom)}</AccordionTrigger>
                      <AccordionContent>
                        <CardView card={c} />
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              ) : null}
            </div>
          )}
        </PageSkeleton>
      </Section>
      <SpecialPrices />
      {open ? (
        <PricesForm
          last={newest ?? null}
          replacing={open.replacing}
          menus={menus.data ?? []}
          onClose={() => setOpen(null)}
          onDone={() => {
            cards.reload();
          }}
        />
      ) : null}
    </div>
  );
}
