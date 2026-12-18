import { FieldContent, FieldDescription, FieldTitle } from "@/components/ui/field";
import { RadioGroupItem } from "@/components/ui/radio-group";

/**
 * One choice of a radio group, drawn as a card with a title and a line under it: for a choice that needs saying
 * what it does. Put it in a `RadioGroup` (a grid of two or three side by side reads best). A disabled one is greyed.
 */
export function ChoiceCard({
  id,
  value,
  title,
  hint,
  disabled,
}: {
  /** Unique on the page, for the label. */
  id: string;
  value: string;
  title: string;
  hint: string;
  disabled?: boolean;
}) {
  return (
    <label
      htmlFor={id}
      className="flex h-full cursor-pointer items-start gap-3 rounded-lg border p-2.5 has-data-checked:border-primary/40 has-data-checked:bg-accent has-data-disabled:cursor-not-allowed has-data-disabled:opacity-60 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
    >
      <RadioGroupItem id={id} value={value} disabled={disabled} />
      <FieldContent>
        <FieldTitle>{title}</FieldTitle>
        <FieldDescription>{hint}</FieldDescription>
      </FieldContent>
    </label>
  );
}
