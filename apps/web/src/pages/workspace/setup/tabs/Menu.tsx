import {
  DEFAULT_POLICY,
  dayName,
  type MenuVersion,
  type PolicyVersion,
  type PolicyView,
  rulesInForce,
  type Weekday,
  weekOrder,
} from "@alimentation/core";
import { PencilIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { getJson } from "@/api";
import { EmptyState, PageSkeleton } from "@/components/app";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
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
import { inOrder, itemName, liveOn, serviceName } from "../../../../catalogue.ts";
import { date } from "../../../../format.ts";
import { useWorkspace } from "../../context.tsx";
import { MenuForm } from "../MenuForm.tsx";
import { LoadError, Section } from "../parts.tsx";
import { useLoad } from "../use-load.ts";

/** One menu as it was set: a table on a wide screen, a day by day list on a phone. */
function MenuView({ menu, working }: { menu: MenuVersion; working: readonly Weekday[] }) {
  const { boot } = useWorkspace();
  const narrow = useIsNarrow();
  const services = inOrder(boot.services).filter((s) => menu.days[s.id] || menu.extras[s.id]);
  const several = boot.services.length >= 2;
  const days = weekOrder(boot.workspace.locale.weekStart).filter((d) => working.includes(d));
  const meal = (svId: string, d: Weekday) => {
    const id = menu.days[svId]?.[d];
    return id ? itemName(boot, id) : "Not served";
  };
  return (
    <div className="flex flex-col gap-3">
      {narrow ? (
        <ItemGroup className="gap-2" aria-label={`Menu from ${date(menu.effectiveFrom)}`}>
          {days.map((d) => (
            <Item key={d} variant="outline" size="sm" role="listitem">
              <ItemContent>
                <ItemTitle>{dayName(d)}</ItemTitle>
                {services.map((sv) => (
                  <ItemDescription key={sv.id}>
                    {several ? `${sv.name}: ` : ""}
                    {meal(sv.id, d)}
                  </ItemDescription>
                ))}
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      ) : (
        <div className="rounded-xl border">
          <Table aria-label={`Menu from ${date(menu.effectiveFrom)}`}>
            <TableHeader>
              <TableRow>
                <TableHead>Day</TableHead>
                {services.map((sv) => (
                  <TableHead key={sv.id}>{several ? sv.name : "Meal"}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {days.map((d) => (
                <TableRow key={d}>
                  <TableHead scope="row" className="font-medium">
                    {dayName(d)}
                  </TableHead>
                  {services.map((sv) => (
                    <TableCell key={sv.id}>{meal(sv.id, d)}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {services.map((sv) => {
        const rest = menu.extras[sv.id] ?? [];
        return rest.length > 0 ? (
          <p key={sv.id} className="text-sm text-muted-foreground">
            {several ? `${serviceName(boot, sv.id)} extras: ` : "Extras: "}
            {rest.map((id) => itemName(boot, id)).join(", ")}.
          </p>
        ) : null;
      })}
      {menu.note ? <p className="text-sm text-muted-foreground">{menu.note}</p> : null}
    </div>
  );
}

/** The menus of a kitchen, newest first. Every kitchen has them, whether or not it tracks money. */
export function MenuTab() {
  const ws = useWorkspace();
  const menus = useLoad(() => getJson<MenuVersion[]>(`${ws.api}/menus`), ws.api);
  const pols = useLoad(
    () =>
      getJson<{ effectiveFrom: string; billingFrom: string; doc: PolicyView }[]>(
        `${ws.api}/policies`,
      ),
    ws.api,
  );
  const [open, setOpen] = useState(false);
  // The menu being edited: it keeps its date, and what is saved takes its place while its month is open.
  const [editing, setEditing] = useState<MenuVersion | null>(null);
  const list = [...(menus.data ?? [])].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  // The meal days in force this month: a version saved for a later month does not change them yet.
  const current = pols.data?.length
    ? (rulesInForce(pols.data as unknown as PolicyVersion[], ws.boot.today) as PolicyView)
    : (ws.boot.policy ?? DEFAULT_POLICY);
  const working = current.workingDays as Weekday[];
  // A menu puts meals on days in a service: it needs one of each, made first under What you serve.
  const hasService = liveOn(ws.boot.services, ws.boot.today).length > 0;
  const hasMeal = liveOn(ws.boot.catalogue, ws.boot.today).some((i) => i.kind === "meal");
  const canMake = hasService && hasMeal;
  const [newest, ...older] = list;
  const loading = menus.loading && !menus.data;
  return (
    <div className="flex flex-col gap-4">
      <LoadError
        error={menus.error ?? pols.error}
        onRetry={() => {
          menus.reload();
          pols.reload();
        }}
      />
      <Section
        title="Menu"
        description="What is served on each day the kitchen cooks. A new menu applies from its date onwards."
        // The one button stays where it is, empty or not; an empty list only says what to do with it.
        actions={
          <Button
            type="button"
            disabled={!ws.writable || !canMake || !menus.data}
            onClick={() => setOpen(true)}
          >
            <PlusIcon aria-hidden="true" data-icon="inline-start" />
            New menu
          </Button>
        }
      >
        <PageSkeleton loading={loading} variant="table">
          {(menus.error ?? pols.error) && !menus.data ? null : !canMake ? (
            <EmptyState
              title={hasService ? "Add what you serve first" : "Add a service first"}
              description={
                hasService
                  ? "A menu puts meals on days. Add a meal, such as Thali, under What you serve."
                  : "A menu puts meals on days in a service, such as Lunch. Add one under What you serve."
              }
              action={
                <Button nativeButton={false} render={<Link href={`${ws.base}/setup/items`} />}>
                  Go to What you serve
                </Button>
              }
            />
          ) : list.length === 0 ? (
            <EmptyState
              title="No menu yet"
              description="Meals are counted from the day a menu starts. Choose New menu to begin."
            />
          ) : (
            <div className="flex flex-col gap-4">
              {newest ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="font-medium">From {date(newest.effectiveFrom)}</h3>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!ws.writable}
                      onClick={() => setEditing(newest)}
                    >
                      <PencilIcon aria-hidden="true" data-icon="inline-start" />
                      Edit
                    </Button>
                  </div>
                  <MenuView menu={newest} working={working} />
                </div>
              ) : null}
              {older.length > 0 ? (
                <Accordion className="rounded-lg border px-3">
                  {older.map((m) => (
                    <AccordionItem key={m.id} value={m.id}>
                      <AccordionTrigger>Earlier: from {date(m.effectiveFrom)}</AccordionTrigger>
                      <AccordionContent>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="mb-3"
                          disabled={!ws.writable}
                          onClick={() => setEditing(m)}
                        >
                          <PencilIcon aria-hidden="true" data-icon="inline-start" />
                          Edit
                        </Button>
                        <MenuView menu={m} working={working} />
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              ) : null}
            </div>
          )}
        </PageSkeleton>
      </Section>
      {editing ? (
        <MenuForm
          key={editing.id}
          last={editing}
          replacing={editing}
          working={working}
          onClose={() => setEditing(null)}
          onDone={() => {
            menus.reload();
          }}
        />
      ) : null}
      {open ? (
        <MenuForm
          last={newest ?? null}
          working={working}
          onClose={() => setOpen(false)}
          onDone={() => {
            menus.reload();
          }}
        />
      ) : null}
    </div>
  );
}
