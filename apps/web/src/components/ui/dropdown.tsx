"use client";

import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface Choice {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}
type Entry = Choice | { group: ReactNode; choices: Choice[] };

/** Reads `<option>` and `<optgroup>` children, so a list is written the way a form list always was. */
function entriesOf(children: ReactNode): Entry[] {
  const out: Entry[] = [];
  const optionOf = (
    el: ReactElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>,
  ): Choice => ({
    value: String(el.props.value ?? el.props.children ?? ""),
    label: el.props.children,
    disabled: el.props.disabled,
  });
  const walk = (nodes: ReactNode) => {
    for (const n of Children.toArray(nodes)) {
      if (!isValidElement(n)) continue;
      const el = n as ReactElement<{
        label?: string;
        children?: ReactNode;
        value?: string;
        disabled?: boolean;
      }>;
      if (el.type === Fragment) walk(el.props.children);
      else if (el.type === "option") out.push(optionOf(el));
      else if (el.type === "optgroup") {
        const choices: Choice[] = [];
        for (const o of Children.toArray(el.props.children)) {
          if (isValidElement(o) && o.type === "option") choices.push(optionOf(o as typeof el));
        }
        out.push({ group: el.props.label, choices });
      }
    }
  };
  walk(children);
  return out;
}

export interface DropdownProps {
  id?: string;
  name?: string;
  value: string;
  onChange?: (e: { target: { value: string } }) => void;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  size?: "sm" | "default";
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  /** Shown in the field while `value` is empty; it is not one of the choices. */
  placeholder?: string;
  children: ReactNode;
}

/**
 * The one dropdown. It lists `<option>`s like a plain select but draws the list itself, so it follows the
 * theme everywhere and reads the same in every browser. Pick by label or by arrow keys; Escape closes it.
 */
export function Dropdown({
  value,
  onChange,
  children,
  className,
  size = "default",
  disabled,
  id,
  name,
  required,
  placeholder,
  ...aria
}: DropdownProps) {
  const entries = entriesOf(children);
  const flat = entries.flatMap((e) => ("choices" in e ? e.choices : [e]));
  const items = flat.map((c) => ({ value: c.value, label: c.label }));
  const item = (c: Choice) => (
    <SelectItem key={c.value} value={c.value} disabled={c.disabled}>
      {c.label}
    </SelectItem>
  );
  return (
    <Select
      value={value === "" && placeholder !== undefined ? null : value}
      items={items}
      disabled={disabled}
      name={name}
      required={required}
      onValueChange={(v) => {
        // The list changing under a value that is no longer in it reports "nothing"; that is not a choice.
        if (v === null || v === undefined) return;
        onChange?.({ target: { value: String(v) } });
      }}
    >
      <SelectTrigger id={id} size={size} className={cn("w-fit", className)} {...aria}>
        <SelectPrimitive.Value {...(placeholder !== undefined ? { placeholder } : {})} />
      </SelectTrigger>
      <SelectContent
        alignItemWithTrigger={false}
        className="min-w-(--anchor-width) w-auto max-w-[min(32rem,92vw)]"
      >
        {entries.map((e, i) =>
          "choices" in e ? (
            <SelectGroup key={`g${i}`}>
              <SelectLabel>{e.group}</SelectLabel>
              {e.choices.map(item)}
            </SelectGroup>
          ) : (
            item(e)
          ),
        )}
      </SelectContent>
    </Select>
  );
}
