import { balance, money, moneyIn } from "@/format";
import { cn } from "@/lib/utils";

/**
 * An amount for display (DAT-04) in the kitchen's currency: ₹0 for zero, a true minus for a negative, tabular figures. `credit` reads the
 * amount as a balance where positive is credit held ("Credit ₹580"). `fraction` shows every place on every amount,
 * so a column of them lines up: set it on every cell of the column or none.
 */
export function Money({
  paise,
  credit = false,
  fraction = false,
  currency,
  className,
}: {
  paise: number;
  /**
   * The currency's code, for an amount that is not in the kitchen being read: a head office's, or a list of kitchens.
   * Left out, it is in the kitchen's own currency.
   */
  currency?: string;
  credit?: boolean;
  fraction?: boolean;
  className?: string;
}) {
  const text =
    currency !== undefined
      ? moneyIn(currency, paise, { fixed: fraction })
      : credit
        ? balance(paise, { fixed: fraction })
        : money(paise, { fixed: fraction });
  return <span className={cn("tabular-nums", className)}>{text}</span>;
}
