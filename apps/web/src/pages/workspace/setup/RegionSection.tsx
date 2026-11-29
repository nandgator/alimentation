import { type KitchenLocale, sameCurrency } from "@alimentation/core";
import { useState } from "react";
import { z } from "zod";
import { api } from "@/api";
import { RegionFields, regionParts, toast, useAppForm } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useWorkspace } from "../context.tsx";
import { FormModal, Section } from "./parts.tsx";

const cardsOf = (l: KitchenLocale, withCurrency: boolean) => {
  const p = regionParts(l);
  return [
    ...(withCurrency ? [{ id: "currency", title: "Currency", value: p.currency }] : []),
    { id: "language", title: "Language and numbers", value: p.language },
    { id: "zone", title: "Time zone", value: p.timeZone },
    { id: "week", title: "Weeks start on", value: p.weekStart },
    { id: "dates", title: "Dates", value: p.dates },
    { id: "fy", title: "Financial year starts", value: p.financialYear },
  ];
};

function RegionForm({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const was = ws.boot.workspace.locale;
  const editable = ws.boot.workspace.currencyEditable;
  const form = useAppForm(z.object({}), {});
  const [value, setValue] = useState<KitchenLocale>(was);
  const changed = JSON.stringify(value) !== JSON.stringify(was);
  const zoneMoves = value.timeZone !== was.timeZone;
  return (
    <FormModal
      form={form}
      title="Change the region"
      description="How this kitchen writes money and dates. Nothing already recorded changes: only how it is shown."
      submitLabel="Save region"
      busyLabel="Saving…"
      onClose={onClose}
      changed={changed}
      onSubmit={async () => {
        if (!changed) return;
        const patch: Partial<KitchenLocale> = {};
        if (!sameCurrency(value.currency, was.currency)) patch.currency = value.currency;
        for (const k of [
          "language",
          "timeZone",
          "weekStart",
          "dateFormat",
          "fyStartMonth",
        ] as const)
          if (value[k] !== was[k]) (patch as Record<string, unknown>)[k] = value[k];
        await api.patch(`${ws.api}/locale`, patch);
        toast.success("Region saved.");
        ws.reload();
      }}
    >
      <RegionFields
        value={value}
        onChange={setValue}
        showCurrency={ws.money}
        currencyLockedReason={
          editable
            ? undefined
            : "Fixed: prices, payments or bills already exist in this currency, and changing it would misread every one of them."
        }
      />
      {zoneMoves ? (
        <Alert>
          <AlertDescription>
            A new time zone moves where each day starts and ends, and so the cut-off for exceptions.
            Dates already recorded do not change.
          </AlertDescription>
        </Alert>
      ) : null}
    </FormModal>
  );
}

/** The kitchen's region (WP-L): what it is now, and a form to change it. The currency is read-only once money is in it. */
export function RegionSection() {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);
  const locale = ws.boot.workspace.locale;
  return (
    <>
      <Section
        title="Region"
        description={
          ws.money && !ws.boot.workspace.currencyEditable
            ? "How this kitchen writes money and dates. The currency is fixed now that prices, payments or bills exist."
            : "How this kitchen writes money and dates."
        }
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={!ws.writable}
            onClick={() => setOpen(true)}
          >
            Change the region
          </Button>
        }
      >
        <div className="grid gap-3 md:grid-cols-3">
          {cardsOf(locale, ws.money).map((c) => (
            <Card key={c.id}>
              <CardHeader>
                <CardTitle>{c.title}</CardTitle>
              </CardHeader>
              <CardContent className="font-medium">{c.value}</CardContent>
            </Card>
          ))}
        </div>
      </Section>
      {open ? <RegionForm onClose={() => setOpen(false)} /> : null}
    </>
  );
}
