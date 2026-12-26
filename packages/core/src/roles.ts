import type { Role } from "./types.ts";

/**
 * How far a role reaches in an action: over everyone's, over its own, only when the kitchen's own rule allows it
 * (the policy then checks that rule), or not at all.
 */
export type Scope = "all" | "own" | "rule" | "none";

/**
 * One thing a role may do in a kitchen, in the words the admin reads. This is the single statement of who may do
 * what: the "Roles in this kitchen" page shows it, and it is the shape the rules will move into one at a time.
 *
 * `enforced` marks the actions the database itself reads from its `role_action` table (`role_may()` in the
 * policies), so that the table and this list cannot differ (a test says so). The others are still enforced by the
 * policies and the service, which a test of each role's reach keeps in step with what is said here.
 */
export interface RoleAction {
  /** A stable name, `area.verb`. It is what the database stores for an enforced action. */
  id: string;
  area: "Setup" | "People" | "Meals" | "Payments" | "Books";
  /** What a person can do, in a sentence that starts with a verb. */
  what: string;
  /** How far each role reaches. `supplier` is the cook. */
  scope: Record<Role, Scope>;
  /** What the kitchen's own rules or the day change about it, when they do. */
  note?: string;
  /** The database reads this action from `role_action`. */
  enforced?: true;
}

const only = (admin: Scope, supplier: Scope, consumer: Scope): Record<Role, Scope> => ({
  admin,
  supplier,
  consumer,
});

export const ROLE_ACTIONS: readonly RoleAction[] = [
  {
    id: "setup.write",
    area: "Setup",
    what: "Set what the kitchen serves, the menu, the prices, the rules and the holidays",
    scope: only("all", "none", "none"),
    note: "Never prices or rules for the cook; what a cook may add is listed below.",
    enforced: true,
  },
  {
    id: "item.add.meal",
    area: "Setup",
    what: "Add a meal",
    scope: only("all", "all", "none"),
    note: "The cook adds a meal when making a special.",
    enforced: true,
  },
  {
    id: "item.add.dish",
    area: "Setup",
    what: "Add a dish",
    scope: only("all", "rule", "none"),
    note: "The cook can when the kitchen lets them edit plates.",
    enforced: true,
  },
  {
    id: "item.add.extra",
    area: "Setup",
    what: "Add an extra (such as a roti)",
    scope: only("all", "none", "none"),
    enforced: true,
  },
  {
    id: "plate.edit",
    area: "Setup",
    what: "Change what a meal's plate is made of, and its swaps",
    scope: only("all", "rule", "none"),
    note: "The cook can when the kitchen lets them edit plates.",
    enforced: true,
  },
  {
    id: "special.write",
    area: "Setup",
    what: "Make, change or end a special",
    scope: only("all", "all", "none"),
    enforced: true,
  },
  {
    id: "people.manage",
    area: "People",
    what: "Add, edit, invite and disable people, and change the roles they hold",
    scope: only("all", "none", "none"),
    enforced: true,
  },
  {
    id: "people.read",
    area: "People",
    what: "See who the members are",
    scope: only("all", "all", "own"),
  },
  {
    id: "meals.skip",
    area: "Meals",
    what: "Record that a member skips a meal",
    scope: only("all", "none", "own"),
    enforced: true,
  },
  {
    id: "meals.plate",
    area: "Meals",
    what: "Record a plate change, or sign someone up for a special",
    scope: only("all", "all", "own"),
    note: "A member's own plate change follows the kitchen's rule for who changes a plate.",
    enforced: true,
  },
  {
    id: "meals.extra",
    area: "Meals",
    what: "Record an extra",
    scope: only("all", "rule", "own"),
    note: "The cook can for others when the kitchen's rule is that the cook records everything.",
    enforced: true,
  },
  {
    id: "meals.kitchen-off",
    area: "Meals",
    what: "Mark the kitchen off for a day",
    scope: only("all", "all", "none"),
    enforced: true,
  },
  {
    id: "meals.correct",
    area: "Meals",
    what: "Change or remove anything someone else recorded",
    scope: only("all", "none", "none"),
    note: "Everyone can change what they recorded themselves.",
    enforced: true,
  },
  {
    id: "meals.correct-plates",
    area: "Meals",
    what: "Change or remove a plate change, extra or sign-up someone else recorded",
    scope: only("all", "all", "none"),
    enforced: true,
  },
  {
    id: "meals.days",
    area: "Meals",
    what: "Add or take away a day on a service that is on request",
    scope: only("all", "all", "own"),
    enforced: true,
  },
  {
    id: "standing.set",
    area: "Meals",
    what: "Set a regular change to a plate",
    scope: only("all", "all", "rule"),
    note: "A member can set their own when the kitchen lets members change plates themselves.",
    enforced: true,
  },
  {
    id: "standing.end",
    area: "Meals",
    what: "Change or end a regular change",
    scope: only("all", "all", "own"),
    enforced: true,
  },
  {
    id: "request.make",
    area: "Meals",
    what: "Ask for a plate change",
    scope: only("none", "none", "own"),
    note: "In a kitchen where plates are changed by asking.",
    enforced: true,
  },
  {
    id: "request.decide",
    area: "Meals",
    what: "Accept or decline an ask",
    scope: only("all", "all", "none"),
    enforced: true,
  },
  {
    id: "request.withdraw",
    area: "Meals",
    what: "Withdraw an ask",
    scope: only("all", "none", "own"),
    enforced: true,
  },
  {
    id: "request.void",
    area: "Meals",
    what: "Void the decision on an ask",
    scope: only("all", "none", "none"),
    enforced: true,
  },
  {
    id: "claim.make",
    area: "Payments",
    what: "Say that a payment was made",
    scope: only("all", "none", "own"),
    enforced: true,
  },
  {
    id: "claim.decide",
    area: "Payments",
    what: "Confirm a payment, or mark it not received",
    scope: only("none", "all", "none"),
    note: "Only the cook decides, even when the admin is also the cook; the admin can reverse.",
    enforced: true,
  },
  {
    id: "claim.reverse",
    area: "Payments",
    what: "Reverse a decision on a payment",
    scope: only("all", "own", "none"),
    note: "The cook can take back only their own decision, on the day they made it.",
    enforced: true,
  },
  {
    id: "settlement.record",
    area: "Payments",
    what: "Record a settlement of a payment or a query",
    scope: only("all", "none", "none"),
    enforced: true,
  },
  {
    id: "month.close",
    area: "Books",
    what: "Close a month, or reopen one",
    scope: only("all", "none", "none"),
    enforced: true,
  },
  {
    id: "month.write-closed",
    area: "Books",
    what: "Change the records of a closed month",
    scope: only("all", "none", "none"),
    note: "Not where the kitchen closes a month to the admin too.",
    enforced: true,
  },
  {
    id: "books.read",
    area: "Books",
    what: "See bills, payments and closed months",
    scope: only("all", "all", "own"),
  },
  {
    id: "history.read",
    area: "Books",
    what: "See what changed, under History",
    scope: only("all", "all", "own"),
    note: "The cook sees meals, payments and prices, not people. A member sees their own records and what everyone is billed by.",
  },
  {
    id: "audit.read",
    area: "Books",
    what: "Read the whole audit trail",
    scope: only("all", "none", "none"),
    enforced: true,
  },
];

/**
 * What an app that a person connects may be given, besides reading. Reading is always given (everything the role
 * can read), so the actions that only read are not listed; nor is the right to change a closed month, which is not
 * a thing an app is asked about. Each of the others is ticked or not by the person, and only those the role has
 * at all (its scope is not "none") are offered.
 */
export const READ_ACTIONS: readonly string[] = [
  "people.read",
  "books.read",
  "history.read",
  "audit.read",
];
const NOT_ASKED: readonly string[] = ["month.write-closed"];

export const grantableActions = (role: Role): RoleAction[] =>
  ROLE_ACTIONS.filter(
    (a) => a.scope[role] !== "none" && !READ_ACTIONS.includes(a.id) && !NOT_ASKED.includes(a.id),
  );
