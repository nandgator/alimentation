/**
 * Wording shown to people when a rule stops them. Kept apart from the rules so the
 * rules can be tested by code, not by sentence, and so the words can be translated.
 */

export const MSG = {
  archivedMonth:
    "Those records were handed over as a backup and are no longer kept here. Record it on the first live month.",
  monthClosed: "That month is closed. Ask the admin to change it.",
  monthClosed2:
    "That month is closed and this workspace does not allow changes after close. Reopen it first.",
  changesAfterClose:
    "That month is closed. The bill stays as closed and the change will be flagged.",
  unknownChange: "Choose one of the listed changes.",
  unknownService: "No such service.",
  unknownItem: "No such item.",
  shapeNoItem: "Leave and Supplier Off do not take an item.",
  shapeService: "Choose which service this is for.",
  shapeItem: "Choose which item.",
  itemKindMeal: "That must be a meal.",
  itemKindDish: "That must be a dish.",
  itemKindExtra: "An extra must be an add-on.",
  itemArchived: "That item is not offered any more.",
  itemNotOffered: "That service does not offer that item on that day.",
  notOnPlate: "That dish is not on the plate that day.",
  swapNotOffered: "That dish is not one of the swaps offered for it.",
  portionFixed: "That dish comes in one portion; it cannot be changed.",
  portionRange: (max: number): string => `A portion must be a whole number from 0 to ${max}.`,
  swapOrPortion: "Give a swap or a portion.",
  noChange: "That is what is already served.",
  noChangeBack: "That is already the menu's dish. To go back to it, remove the change.",
  skipping: "You are skipping that day.",
  emptyPlate: "That leaves nothing on the plate. Use Skip instead.",
  specialNotOptin: "Only a special that people sign up for can be joined.",
  joinNeedsSpecial: "Choose which special to join.",
  specialNotFound: "No such special on that day.",
  staffRecords: "In this kitchen the cook records plate changes. Tell your cook.",
  askInstead: "In this kitchen the cook decides plate changes. Ask your cook instead.",
  askNotNeeded: "In this kitchen you can change your plate yourself.",
  askNotAllowed: "In this kitchen the cook records plate changes, so there is nothing to ask.",
  shapePlateOnly: "Only a plate change takes a dish to swap to.",
  shapeJoinOnly: "Only joining a special takes a special.",
  serviceNotServed: "That service is not served on that day.",
  notEnrolled: "That person does not take that service on that date.",
  onRequestDayByDay: "A service on request is added one day at a time, not as a stretch of days.",
  notOnRequest: "That service already counts its members every day; nobody is added for a day.",
  alreadyAdded: "That person is already added for that day.",
  notAdded: "That person is not added for that day.",
  addedHasChanges: "Take off that day's changes and extras first.",
  overlappingScope:
    "That overlaps something already logged for this day: a whole day and a single service cannot both be logged.",
  notADate: "A date is required.",
  shape: "Supplier Off applies to all consumers.",
  shape2: '"All consumers" can only be used with Supplier Off.',
  shape3: "Choose who this is for.",
  qtyRequired: "Enter how many.",
  qtyRange: (max: number): string => `How many must be a whole number between 1 and ${max}.`,
  partsInUse:
    "Some of this has already been recorded in parts, so it cannot go back to whole units.",
  portionPriceQty:
    "A fixed price for a portion must be a portion the item can be taken in, such as ½.",
  portionPriceTwice: "A portion has a fixed price twice.",
  notInParts: "That dish is not counted in parts. Use a whole number.",
  qtyNotAllowed: "A quantity only applies to an extra.",
  roleCannot: "Only the supplier can mark the kitchen off.",
  forSelfOnly: "You can only log for yourself.",
  roleCannot2:
    "The cook can mark the kitchen off and record plate changes. The rest is for the person or the admin.",
  cookExtraNeedsStaff:
    "In this kitchen members take their own extras. The cook can record an extra for someone only when the kitchen's rule is that the cook records plate changes.",
  notWorkingDay: "That is not a working day.",
  unknownPerson: "No such person.",
  notAConsumer: "Only consumers are billed.",
  inactiveOnDate: "That person is not billed on that date.",
  duplicate: "That is already logged for this day.",
  holiday: "That day is a holiday, so no meal is billed anyway.",
  onlyAuthor: "Only the person who logged this can change it.",
  cutoffPassed:
    "The cut-off for that day has passed. Ask the admin to add it for you: it will be marked late.",
  lateEntry:
    "That day has already passed. You can still add this, and it will be marked late so the supplier can see it was added afterwards.",
  roleCannot3: "The supplier decides on claims; they do not file them.",
  claimsDisabled: "This workspace records payments directly. Ask the supplier.",
  forSelfOnly2: "You can only claim for yourself.",
  notAConsumer2: "Only consumers pay.",
  amount: "The amount must be more than zero.",
  method: "Choose how you paid.",
  monthRange: "Choose the month this pays for.",
  monthRange2: "That month is outside the months billed to this person.",
  notADate2: "Enter the date you paid.",
  paidInFuture: "The payment date cannot be in the future.",
  roleCannot4: "Only the supplier decides on claims.",
  noSuchClaim: "No such claim.",
  alreadyDecided: "This claim has already been decided and cannot change.",
  shape4: "Decide Confirmed or Disputed.",
  reasonRequired: "Say why you are disputing it.",
  roleCannot5: "Only the admin or the cook who decided can reverse a decision.",
  notYourDecision: "Only the cook who made this decision can take it back.",
  decisionDayPassed: "A decision can be taken back only on the day it was made. Ask the admin.",
  notDecided: "There is no decision to reverse.",
  alreadyVoid: "That decision was already reversed.",
  reasonRequired2: "Say why you are reversing it.",
  onlyAuthor2: "Only the person who filed this can withdraw it.",
  alreadyDecided2: "This claim has been decided and cannot change.",
  notADate3: "Enter the date the new rates start.",
  notADate4: "Enter the date the new menu starts.",
  endFromTomorrow: "A regular change can end from today on; not before.",
  noMenuYet: "There is no menu yet, so there is nothing to count. Add one under Menu.",
  menuServesNothing:
    "The menu serves no meal on one of the days you cook. Give every working day a meal under Menu.",
  noServiceForWorkingDay: "Every working day needs at least one service with a meal.",
  menuServiceArchived: "A retired service cannot be on a new menu.",
  menuExtraKind: "A menu's extras must be add-ons.",
  menuOrphansLog: "Entries already logged in this menu's period would no longer be valid under it.",
  standingWillLapse: (people: number): string =>
    `${people} ${people === 1 ? "person's regular change" : "people's regular changes"} would stop applying under this menu, because the dish is not on the plate any more.`,
  amountPrice: "A price must be a whole number of paise, zero or more.",
  duplicateLine: "An item can have only one price for the same service.",
  unpricedItems: (names: readonly string[]): string =>
    `Price ${names.length} ${names.length === 1 ? "item" : "items"} to start billing: ${names.join(", ")}.`,
  servedBeforePrices: (served: string, prices: string): string =>
    `Meals from ${served} are not billed, because prices begin on ${prices}. Add prices from ${served} (Rules says how far back they may start), or change when people start.`,
  roleCannot6: "Only the admin can change what the kitchen serves.",
  nameLength: (max: number): string => `A name must be between 1 and ${max} characters.`,
  unitLength: "A unit must be between 1 and 20 characters.",
  nameTaken: "That name is already used, possibly by a retired one.",
  tooMany: (what: string, max: number): string => `A kitchen can have at most ${max} ${what}.`,
  itemKind: "An item is either a meal or an add-on.",
  alreadyArchived: "That is already retired.",
  notRetired: "That is not retired, so there is nothing to bring back.",
  itemInUse:
    "A menu, a plate or a special in force from that date uses it. Take it off first, or retire it after.",
  serviceInUse: "A menu in force from that date serves it. Take it off the menu first.",
  nothingChanged: "Nothing to change.",
  badSpan: "The last day cannot be before the first day.",
  overlappingEnrolment: "That person already takes that service on some of those days.",
  backdatedMenu: "A new menu cannot start in a month that has already closed.",
  duplicateMenu: "There is already a menu starting that day.",
  duplicate2: "A rate card already starts on that date.",
  laterCardExists:
    "There is a later price list, which this would hide for some days. Add the price to the price list from that date instead.",
  backdatedRateCard: "New rates cannot start in a month that has already begun or closed.",
  cutoffPassedOn: (date: string, time: string, daysBefore: number): string =>
    `Exceptions for ${date} had to be logged by ${time} ${daysBefore === 0 ? "that day" : `${daysBefore} day(s) before`}. Ask the admin to add it for you: it will be marked late.`,
} as const;

export const PLATE_MSG = {
  plateMeal: "A plate belongs to a meal.",
  plateDate: "Enter the date the plate starts.",
  plateDishKind: "A plate is made of dishes.",
  plateDishArchived: "A retired dish cannot be on a new plate.",
  plateDuplicateDish: "A dish can be on a plate only once.",
  plateSwapSelf: "A dish cannot be swapped for itself.",
  plateSwapDuplicate: "A swap is listed twice.",
  plateQty: (max: number): string => `A default portion must be a whole number from 0 to ${max}.`,
  plateExists: "There is already a plate from that day. Change it from tomorrow instead.",
  plateOrphansLog:
    "Changes already logged in this plate's period name a dish or a swap that it would no longer have.",
  backdatedPlate: "A new plate cannot start in a month that has already closed.",
  emptyDefaultPlate: "A plate whose every dish is none serves nothing.",
  roleCannotPlate: "Only the admin can change what a plate holds.",
  unpricedDishes: (names: readonly string[]): string =>
    `Price ${names.length === 1 ? "this dish" : "these dishes"} to bill the plate: ${names.join(", ")}.`,
  unpricedSpecial: (names: readonly string[]): string =>
    `Give the special a price, or price ${names.join(", ")}.`,
} as const;

export const SPECIAL_MSG = {
  roleCannot: "Only the cook or the admin can serve a special.",
  notServed: "The kitchen does not serve that service on that day.",
  notAMeal: "A special's meal must be a meal.",
  nothingServed: "A special serves a meal, a dish or an add-on.",
  partKind: (name: string): string =>
    `${name} is a meal. A special serves one meal, and dishes and add-ons.`,
  partUse: (name: string): string =>
    `${name}: a dish is fixed or changeable, an add-on is served to everyone or offered as an extra.`,
  partQtyRange: (name: string, least: string, most: number): string =>
    `${name}: serve from ${least} up to ${most}.`,
  partOffered: (name: string): string => `${name} is offered, so each person says how many.`,
  partTwice: (name: string): string => `${name} is named twice.`,
  partOnPlate: (name: string): string => `${name} is already on the meal's plate.`,
  partsFixed: "A special keeps what it serves. Remove it and make another.",
  exists: "There is already a special instead of the meal for that service and day.",
  existsOptin: "That special is already offered that day.",
  amount: "A special's price must be a whole number of paise, zero or more.",
  amountNoMoney: "This kitchen does not track money, so a special has no price.",
  late: "That is inside the lead time. It is allowed, and everyone on it can skip without a charge.",
  orphans: (n: number): string =>
    `${n} ${n === 1 ? "person has" : "people have"} changed their plate for that day. Clear their changes?`,
  hasJoins: (n: number): string =>
    `${n} ${n === 1 ? "person has" : "people have"} signed up. Remove their sign-ups too?`,
  badMode: "A special is either instead of the meal or for those who sign up.",
} as const;

export const STANDING_MSG = {
  roleCannot: "Only the cook or the admin can set a regular change for someone else.",
  notOnAnyPlate: "No plate has that dish with that swap or portion.",
  overlap: "That person already has a regular change for that dish on those days.",
  locked: "That reaches into a month that is closed. Ask the admin.",
  badSpan: "A regular change cannot end before it starts.",
  notFound: "No such regular change.",
  alreadyEnded: "That regular change has already ended.",
  endBefore: "A regular change cannot end before it began.",
  notStarted: "That regular change has not started; remove it instead.",
} as const;

export const REQUEST_MSG = {
  notFound: "No such ask.",
  decided: "That ask has already been decided.",
  lapsed: "That month is closed, so the ask can no longer be accepted.",
  roleCannot: "Only the cook or the admin can decide an ask.",
  onlyAuthor: "Only the person who asked can withdraw it.",
  shape: "An ask needs a dish, a service and a swap or a portion.",
  endShape: "Choose which regular change to end.",
} as const;
