import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CardHeading } from "../bills/StatCard.tsx";
import { useWorkspace } from "../context.tsx";
import { menuWeek } from "./menuWeek.ts";

/** The menu, read-only: what the kitchen serves on each day of the week, for the consumer to look ahead. */
export function MenuCard() {
  const { boot } = useWorkspace();
  const week = menuWeek(boot, boot.today);
  return (
    <Card aria-labelledby="menu-title">
      <CardHeader>
        <CardTitle>
          <CardHeading id="menu-title">Menu</CardHeading>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {week.length === 0 ? (
          <p className="text-sm text-muted-foreground">There is no menu yet.</p>
        ) : (
          <dl className="divide-y">
            {week.map((d) => (
              <div key={d.weekday} className="flex justify-between gap-4 py-2 text-sm">
                <dt className="font-medium">{d.name}</dt>
                <dd className="text-right text-muted-foreground">
                  {d.meals.map((m) => (
                    <div key={m.serviceId}>
                      {d.meals.length > 1 ? `${m.serviceName}: ` : ""}
                      {m.mealName}
                    </div>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}
