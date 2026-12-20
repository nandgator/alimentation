# Layout review: tablets

This review covers the layout of the web app (`apps/web`, branch `build`, commit `3ec3dad`) on tablets. It follows the
phone review in `phone.md` and does not repeat it: where a phone finding also shows on a tablet, it is named by its id
with the tablet numbers.

**How it was done.** Playwright (Chromium) with `isMobile` and `hasTouch` on and an iPad user agent, so
`(pointer: coarse)` matched and `(hover: hover)` did not, at 768x1024 (iPad mini, portrait), 820x1180 (iPad Air,
portrait), 1024x768 (iPad mini, landscape), 1180x820 (iPad Air, landscape) and 1024x1366 (iPad Pro 12.9, portrait).
The 49 kitchen screen states of the phone run (admin, cook and consumer; the money, meals-only and empty kitchens; every
hub tab in `apps/web/src/pages/workspace/sections.ts`) were opened at all five sizes and measured before they were shot:
the shell in use, the content column, `scrollWidth`, tables and their columns, sideways and inner scrollers, cut text,
fixed and sticky bars, and every control under 44px. The shell sheets and menus, the command menu, the folded sidebar,
a toast, and 30 dialogs, side sheets, row menus and confirmations were opened at all five sizes. The pages outside a
kitchen and the Operator page were measured at all five. A dark pass was taken at 1024x768 (admin, 18 screens) and
768x1024 (consumer, 7 screens). The causes were then read in the code.

**Where the evidence is.** Screenshots and scripts are in the session scratchpad,
`/tmp/claude-1000/-home-joe-dev-alimentation/32cd6150-33b8-42e6-b052-f20bba8f047f/scratchpad/layout-review/tablet/`.
Below, `shots/…` is relative to that folder. Names end in the viewport: `p768`, `p820`, `l1024`, `l1180`, `p1024`. A
name ending `-full` is a full-page capture, in which a fixed bar is drawn where the first screen ends; that is an
artefact of the capture. The measurements are in `k-*.json` and `log-d-*.txt` there.

**Severity.** High: broken or unusable. Medium: clearly wrong or awkward. Low: polish.

**Counts.** 0 high, 10 medium, 7 low. Eight phone findings also apply to tablets (section 2, "Phone findings that hold
on tablets").

## 1. Summary: the changes that would help most, in order

1. **Fold the sidebar to a rail from 1024 to 1279, and make the rail work under a finger** (T-F01, T-F04). Turning an
   iPad mini from portrait to landscape narrows the page from 736px to 720px, because the 256px sidebar opens
   expanded. Two tables that fit in portrait then scroll sideways. Folded, the column is 920px at 1024 and 1,076px at
   1180. The rail's buttons are 32x32 on touch and its labels are hover-only tooltips, so it needs 44px buttons and a
   label under each icon.
2. **Give portrait tablets a shell made for their width** (T-F02). From 768 to 1023 the phone shell is stretched: five
   bottom-bar items 152px wide with Bills, Setup and Books still behind More, a top bar that only repeats the page title,
   16px gutters, full-width shell sheets, and no search or command menu.
3. **Key two-column layouts to the column, not the screen** (T-F03). Home and the person page are one column in the
   736–788px columns of portrait tablets and two columns in the 720px column of a landscape iPad mini. Container
   queries fix it; the consumer's Home drops from 1,891px to about 1,500px at 768.
4. **Size touch targets by pointer, not by width** (T-F04, with P-F05). On a tablet the date picker's days are 28x28,
   command-menu items 32px, row-menu and account items 28px.
5. **Make tables fit their column, and stop them scrolling inside themselves** (T-F05, T-F06). Payments' "All" tab is
   899px wide at every tablet size; its row menu is off the edge even at 1180. In landscape a table taller than 70% of
   the screen scrolls inside a 538px box.
6. **Compact Today for a tablet on the counter** (T-TODAY-01, shared with P-TODAY-01 and P-TODAY-02). At 1024x768 the
   first person is at y 521 and two of seven people are on the first screen; each row is 121px tall and 718px wide.
7. **Fix two clear faults in shared components** (T-F07, T-F08). Wide dialogs run edge to edge from 768 to 799px, and
   the command menu draws every item as selected.
8. **Carry the shared phone fixes through** (P-F04, P-F05, P-F12, P-F13, P-F15, P-TODAY-03): 37px line tabs, 28px menu
   items, the toast's hanging close button, the "1 due" badge and 16px checkboxes all show on tablets unchanged.

## 2. Foundations

### T-F01 Turning a tablet changes the shell, and landscape gets the narrowest column

- **Severity:** medium.
- **Viewports:** all five; the switch is at 1024.
- **What is wrong:** The app has three switch points in different places, so the band from 768 to 1023 is a hybrid and
  1024 changes everything at once:

  | Viewport  | Shell         | Content column | Navigation                    | Tables, forms           | Page action    | ⌘K  |
  | --------- | ------------- | -------------- | ----------------------------- | ----------------------- | -------------- | --- |
  | 768x1024  | phone bars    | 736px          | bottom bar, 5 items of 152px  | tables, centred dialogs | fixed bar      | no  |
  | 820x1180  | phone bars    | 788px          | bottom bar, 5 items of 162px  | tables, centred dialogs | fixed bar      | no  |
  | 1024x768  | sidebar 256px | 720px          | sidebar, expanded             | tables, centred dialogs | header button  | yes |
  | 1180x820  | sidebar 256px | 876px          | sidebar, expanded             | tables, centred dialogs | header button  | yes |
  | 1024x1366 | sidebar 256px | 720px          | sidebar, expanded             | tables, centred dialogs | header button  | yes |

  Turning an iPad mini from portrait to landscape makes the column narrower (736 to 720px), not wider. Month end's
  table fits at 768 (734px) and scrolls at 1024 (728px in 718px), hiding the row menu. Payments' table scrolls by 3px at
  768 and by 19px at 1024. The sidebar opens expanded at every width unless the person has folded it before.

- **Screenshots:** `shots/t-admin-money-payments-p768.png` and `shots/t-admin-money-payments-l1024.png` (the same table,
  the fade at the right edge in both), `shots/t-admin-money-books-month-end-l1024.png`,
  `shots/d-admin-rail-l1024.png` (folded: the column is 968px wide).
- **Cause:** `shell/WorkspaceShell.tsx:25` (`WIDE = "(min-width: 1024px)"` picks the shell). `hooks/use-media-query.ts:19`
  (`useIsNarrow`, 767px, picks tables and dialogs). `pages/workspace/payments/Payments.tsx:49` and
  `components/ui/sonner.tsx:17` each ask for 1024 again. `shell/DesktopShell.tsx:47-55` and `:125` open the sidebar
  unless a cookie says it was folded.
- **Fix:** Keep the switch at 1024: a bottom bar suits a portrait tablet held in two hands, a sidebar suits landscape.
  Open the sidebar folded from 1024 to 1279: `defaultOpen` is the cookie when there is one, otherwise
  `matchMedia("(min-width: 1280px)").matches`. That gives a 920px column at 1024 and 1,076px at 1180. Make the rail
  usable by touch first (T-F04). Export one `useWideShell()` from `WorkspaceShell.tsx` and use it in `Payments.tsx:49`
  and `sonner.tsx:17`, so the page action and the toasts always follow the shell. Add 1024x768 and 768x1024 to the sizes
  the e2e sweeps and the design docs test (`docs/site/docs/design/principles.md:131` and `foundations.md:238` name only
  390x844 and 1440x900), and add a tablet row to the breakpoint table at `foundations.md:241-245`.
- **Interaction with phone fixes:** P-F09 adds `(max-height: 500px) and (pointer: coarse)` to `useIsNarrow`. Tablets are
  at least 768px tall, so they are not affected, and nothing here changes a phone.
- **Pages:** every kitchen screen in landscape; Payments and Month end most.

### T-F02 From 768 to 1023 the phone shell is stretched, not adapted

- **Severity:** medium.
- **Viewports:** 768x1024, 820x1180.
- **What is wrong:**
  - The bottom bar has five items 152px wide at 768 (162px at 820); the design gives 48px
    (`foundations.md:162`). An admin still finds Bills, Setup and Books behind More, which opens a 768px-wide sheet with
    three rows, although all seven sections fit in the bar at 109px each.
  - The top bar holds the kitchen avatar, the page title and the account avatar, with 600px of nothing between. The
    title repeats the H1 just below it ("People", then "People").
  - There is no search: the command menu and its ⌘K and `/` shortcuts exist only in the desktop shell, so an iPad with
    a keyboard has none below 1024.
  - The gutters are 16px, as on a phone; the desktop shell uses 24px.
  - The Kitchens and Account sheets span the screen: "Sign out" and "Help and guides" are 736px-wide buttons.
- **Screenshots:** `shots/t-admin-money-home-p768.png`, `shots/d-admin-more-p768.png`, `shots/d-admin-account-p768.png`,
  `shots/t-admin-money-people-p768.png` (the title twice).
- **Cause:** `shell/PhoneShell.tsx:87-127` (the top bar), `:133` (`main`, `px-4 pt-4`), `:139` (the bar,
  `grid auto-cols-fr`). `pages/workspace/sections.ts:136-139` (`NAV.admin.bar`, four items and More).
  `shell/shell.css:73-76` (`.shell-sheet`, full width). `shell/DesktopShell.tsx:180` and `:192` (the search button and
  `CommandMenu` are mounted only there).
- **Fix:**
  - From 768, put every section in the bar: in `navFor` (`sections.ts:169`), or in `useShellNav`, use `side` for the
    bar and no More when `(min-width: 768px)` matches. Centre the items and cap them (`md:mx-auto md:max-w-3xl` on the
    bar, `max-w-32` on an item).
  - Mount `CommandMenu` in `WorkspaceShell` for both shells. From 768, put `CommandButton` in the phone top bar,
    between the title and the account; drop the title there (`md:sr-only`), since the H1 says it.
  - Give `main` `md:px-6 md:pt-6`.
  - Cap the shell sheets from 768: `max-width: 36rem; margin-inline: auto` in `.shell-sheet`, as
    `pages/workspace/today/AsksSheet.tsx:36` already does with `sm:max-w-xl sm:mx-auto`.
- **Interaction with phone fixes:** all of this is under `md`, so phones keep today's bar, More and title. P-F13's
  badge fix still applies.
- **Pages:** every kitchen screen at 768 and 820.

### T-F03 Two-column layouts follow the screen width, not the page column

- **Severity:** medium.
- **Viewports:** all; the result is inverted between 768–1023 and 1024.
- **What is wrong:** Three pages switch to two columns at the `lg` breakpoint (a 1024px screen). In the phone shell
  at 768 and 820 the column is 736px and 788px, and they stay one column. In the sidebar shell at 1024 the column is
  720px, and they split into two of 352px. So the widest columns get one column and a narrower one gets two.
  - The consumer's Home is 1,891px tall at 768 and 2,022px at 820, against 1,515px at 1024. "Your next meals" is a
    704px card with "Lunch · Veg" at the left and "Skip" 650px away at the right.
  - The person page is 1,314px tall at 768 and 888px at 1024.
  - The admin's Home stacks "Needs you" over "Today" at 768.
- **Screenshots:** `shots/t-member-money-home-p768-full.png` against `shots/t-member-money-home-l1024-full.png`;
  `shots/t-admin-money-people-one-p768-full.png` against `shots/t-admin-money-people-one-l1024.png`.
- **Cause:** `pages/workspace/home/ConsumerHome.tsx:790`, `pages/workspace/home/AdminHome.tsx:70` and
  `pages/workspace/people/PersonPage.tsx:111` (`grid … lg:grid-cols-2`).
- **Fix:** Make the page column a container: `@container` on `main` in `PhoneShell.tsx:133` and on the
  `max-w-6xl` wrapper in `DesktopShell.tsx:189`. Then use `@2xl:grid-cols-2` (42rem, 672px) in place of
  `lg:grid-cols-2`. That gives two columns at 736, 788, 720 and 876, and one on every phone (at most 398px). Use the
  same container for later two-column work (Today, T-TODAY-01).
- **Pages:** consumer Home (money and meals-only), admin Home, a person.

### T-F04 Touch sizes and labels are keyed to width in places, so a tablet gets mouse sizes

- **Severity:** medium.
- **Viewports:** all five (each item names where it shows).
- **What is wrong:** The rule is 44 by 44 under a finger (`foundations.md:155-156`), and hover is "never the only way
  to learn something" (`principles.md:131-132`). On a tablet:
  - **Date picker:** each day is 28x28 with no gap (at 768 and 1024), in a 240px popover. Phones get 44px days.
  - **Command menu** (1024 and up): the items are 368x32 and the search field 32px.
  - **Folded sidebar** (1024 and up): every button is 32x32, the kitchen switcher and account too. The labels are
    tooltips that open on hover only, so under a finger the rail is seven icons with no names.
  - **Dropdown menus:** the kitchen switcher and the account menu in the sidebar have 248x28 items; row menus have
    152x28 items. This is P-F05.
  - **Bills:** the "Projected" badge explains itself only in a tooltip. A tap on it shows nothing.
  - **Search button:** it shows "⌘K" on a tablet with no keyboard.
- **Screenshots:** `shots/d-admin-today-date-p768.png`, `shots/d-admin-command-l1024.png`, `shots/d-admin-rail-l1024.png`,
  `shots/d-admin-kitchens-l1024.png`, `shots/d-admin-bills-tip-p768.png`.
- **Cause:**
  - `components/app/DateField.tsx:97` sets `[--cell-size:--spacing(11)]` only when `narrow`; the calendar's default
    is `--spacing(7)` (`components/ui/calendar.tsx:33`).
  - `components/ui/command.tsx:144` (`py-1.5`, no minimum height) and `:64` (`h-8!`).
  - `components/ui/sidebar.tsx:457` (`group-data-[collapsible=icon]:size-8!`, which overrides the `h-11` that
    `DesktopShell.tsx:148` gives), `:27` (`SIDEBAR_WIDTH_ICON = "3.5rem"`) and `:525` (the tooltip).
  - `components/ui/dropdown-menu.tsx:88` (P-F05).
  - `pages/workspace/bills/Bills.tsx:125-135`.
  - `shell/CommandMenu.tsx:63`.
- **Fix:**
  - Date picker: always `[--cell-size:--spacing(11)] pointer-fine:[--cell-size:--spacing(7)]` in `DateField.tsx:97`.
  - Command menu: `min-h-11 pointer-fine:min-h-8` on `CommandItem` and `h-11! pointer-fine:h-8!` on the input.
  - Rail: add `@custom-variant pointer-coarse (@media (pointer: coarse));` beside `pointer-fine` in `theme.css:23`.
    Under it, give the rail 4.5rem, the buttons `size-11!`, and a 10px label under each icon (`flex-col`, the label's
    `span` shown again). Keep the tooltips for a mouse.
  - Dropdown items: P-F05's `min-h-11 pointer-fine:min-h-8`.
  - Bills: say "Projected: figures to date plus the rest of the month" in the page description, or open it in a
    `Popover` on tap.
  - Search button: hide the `Kbd` under `pointer-coarse` (`pointer-coarse:hidden`).
- **Interaction with phone fixes:** same direction as P-F04 to P-F06: touch first, `pointer-fine:` to shrink. The date
  picker change keeps phones at 44px.
- **Pages:** every page with a date field (Today, Audit, Record a payment, I paid, Add a holiday, Corrections, the
  people forms), the shell at 1024 and up, Bills.

### T-F05 Tables are wider than their column on every tablet

- **Severity:** medium.
- **Viewports:** all five.
- **What is wrong:** Tables keep every cell on one line, so one long value sets a column's width:
  - **Payments, "All" tab:** 899px wide, in 734px (768), 786px (820), 718px (1024 and 1024 portrait) and 874px (1180).
    Status and the row menu are past the edge at every tablet size.
  - **Payments, "To confirm":** 737px in 734px at 768, and in 718px at 1024.
  - **Month end:** 728px in 718px at 1024, with the row menu hidden.
  - **Operator, Kitchens:** 949px in 734px (768) and 786px (820); "Older months" and the row menu are cut.

  The shadow at the right edge is the only sign.

- **Screenshots:** `shots/t-admin-money-payments-all-p768.png`, `shots/t-admin-money-payments-all-l1024.png`,
  `shots/t-admin-money-books-month-end-l1024.png`, `shots/o-op-kitchens-p768.png`.
- **Cause:** `components/ui/table.tsx:70` (`TableCell`: `whitespace-nowrap`). In
  `pages/workspace/payments/ClaimsTable.tsx:95-104` the reference note is meant to wrap (`[overflow-wrap:anywhere]`),
  but the cell's `nowrap` wins. The Method column grows to 222px for "UPI ref 4417 2290 8812 for this month", and
  Person to 237px for "Nisha Venkataraman-Subramaniam". The row menu is the last column
  (`components/app/DataTable.tsx:486-495`), so it goes first when the table is too wide.
- **Fix:** In `ClaimsTable.tsx`, give the Person and Method columns `className: "whitespace-normal min-w-28"` and the
  note `max-w-48`. In the Operator's Kitchens table, the same for Address and Older months, with P-OP-01's shorter
  limit. In `DataTable.tsx:486-495`, pin the actions cell when the table scrolls (`sticky right-0 bg-background`, with
  `shadow-[-1px_0_0_var(--border)]` while `edges.right` is true), so the row menu is always on screen. With T-F01's
  rail, Month end and Payments fit at 1024 as well.
- **Pages:** Payments (all roles), Month end, Operator.

### T-F06 In landscape, a long table scrolls inside a box of 70% of the screen

- **Severity:** medium.
- **Viewports:** 1024x768 and 1180x820 now; every size once a kitchen has more than about ten people.
- **What is wrong:** Every DataTable sits in a box of at most 70% of the screen's height. At 1024x768 that is 538px. The
  People table (10 rows, 654px) scrolls inside it, and so does the page around it (2,688px). At 1180x820 it is 574px.
  In portrait it is 717px, which ten rows fit. Under a finger the two scrolls fight: a swipe that starts on the table
  moves the table, a swipe that starts beside it moves the page. With 20 to 40 people, a normal kitchen, People, Bills
  and Month end would scroll inside themselves at every tablet size.
- **Screenshot:** `shots/t-admin-money-people-l1024.png` (the table runs off the first screen; it scrolls inside
  itself, as measured).
- **Cause:** `components/app/DataTable.tsx:397` (`max-h-[70dvh] overflow-auto`), which is there so the header stays in
  view.
- **Fix:** Keep the cap for a mouse and drop it under a finger: `pointer-fine:max-h-[70dvh]`, with the
  `pointer-coarse` variant of T-F04 if one is wanted. The page then scrolls as one, and pagination already limits the
  rows. If the header should still stay in view, make the table's own box `overflow-x-auto overflow-y-visible`; the
  header cannot stick to the page while the box scrolls sideways, so accept that on touch.
- **Pages:** People, Bills, Month end, Payments, What you serve, Holidays, Operator: every DataTable.

### T-F07 Wide dialogs touch both edges from 768 to 799px

- **Severity:** medium.
- **Viewports:** 768x1024 (and any width from 768 to 799).
- **What is wrong:** "Add an item" and "New menu" measure 768px wide at x 0 on a 768px screen: no margin, and the
  rounded corners are cut by the screen's edges. At 820 they have 26px of margin.
- **Screenshots:** `shots/d-admin-items-add-p768.png`, `shots/d-admin-menu-new-p768.png`.
- **Cause:** `components/app/FormDialog.tsx:269` gives a `wide` dialog `sm:max-w-3xl` (48rem, which is 768px). From
  640px that replaces the `max-w-[calc(100%-2rem)]` of `components/ui/dialog.tsx:51`.
- **Fix:** `sm:max-w-[min(48rem,calc(100%-3rem))]` for `wide`, and `sm:max-w-[min(32rem,calc(100%-2rem))]` for the
  default, so neither can reach the edge.
- **Interaction with phone fixes:** the same kind of fault as P-F10 (alert dialogs at 320), in a different component;
  the two fixes do not touch.
- **Pages:** What you serve (Add an item, Edit), Menu (New menu).

### T-F08 The command menu draws every item as selected

- **Severity:** medium.
- **Viewports:** 1024 and up, where the menu exists (so desktops too).
- **What is wrong:** Every item has the selected background (`oklch(0.965 0.007 85)`), so nothing shows which item
  Enter or a tap on Return will run. Only the first item has `data-selected="true"`; the rest have `"false"`.
- **Screenshot:** `shots/d-admin-command-l1024.png`.
- **Cause:** `components/ui/command.tsx:144` uses `data-selected:bg-muted data-selected:text-foreground` and
  `data-selected:*:[svg]:text-foreground`. In Tailwind v4, `data-selected:` matches the attribute whatever its value,
  and cmdk sets `data-selected="false"` on the items that are not selected.
- **Fix:** `data-[selected=true]:bg-muted data-[selected=true]:text-foreground` and
  `data-[selected=true]:*:[svg]:text-foreground`. Check the other ui components for the same pattern with
  `rg "data-(selected|checked|disabled):" apps/web/src/components/ui`.
- **Pages:** the command menu.

### T-F09 The page action is a full-width bar on portrait tablets

- **Severity:** low.
- **Viewports:** 768x1024, 820x1180.
- **What is wrong:** "Record a payment" and the consumer's "I paid" are a 736px button in a bar fixed above the bottom
  bar, while from 1024 they are a button in the page header. The room the page keeps for it is the phone's, so P-F02's
  arithmetic holds: the last 45px of a long list stay under the bar when scrolled to the end.
- **Screenshots:** `shots/t-admin-money-payments-p768.png`, `shots/d-member-pay-p768.png`.
- **Cause:** `pages/workspace/payments/Payments.tsx:48-65` (`PrimaryAction` asks for `(min-width: 1024px)`).
- **Fix:** Draw it in the header from 768: `(min-width: 768px)` here, or T-F01's shell hook if the bar should follow the
  shell. P-F02's room for the fixed bar is then needed only below 768.
- **Pages:** Payments (admin, cook), Pay (consumer).

### T-F10 In landscape, long forms scroll in a 530–600px window under a fixed description

- **Severity:** low.
- **Viewports:** 1024x768, 1180x820.
- **What is wrong:** Centred dialogs stop at 92% of the height (707px at 1024x768). Their header keeps the description,
  98px for most forms, so the body scrolls in 532px for New menu (1,011px of form) and Change prices (989px), and in
  552px for Record a payment (602px) and Add an extra. The Rules side sheet has a 143px header and scrolls 1,750px in
  548px. The footers stay in view. An on-screen keyboard, not emulated here, would take about half of what is left.
- **Screenshots:** `shots/d-admin-pay-record-l1024.png`, `shots/d-admin-prices-change-l1024.png`,
  `shots/d-admin-rules-change-l1024.png`.
- **Cause:** `components/app/FormDialog.tsx:258` and `:277` (the description in the fixed header).
- **Fix:** P-F11's fix (the description as the first line of the scrolling body, with an `sr-only` copy in the header)
  for the side sheet and for the centred dialog too, not only when `narrow`. That gains 40–90px in every form.
- **Pages:** New menu, Change prices, Change the rules, Region, Record a payment, I paid, Add an extra, Import people.

### Phone findings that hold on tablets

These need no new fix; the tablet numbers are given so the phone fix can be checked at these sizes too.

- **P-F04 (line tabs 37px):** Today's Lunch and Dinner (73x37, 76x37) and the Operator's four tabs (90x37 and the rest)
  at all five sizes.
- **P-F05 (menu items 28px):** row menus (152x28) at all five; on tablets also the sidebar's kitchen switcher and
  account menu (248x28, 1024 and up).
- **P-F12 (toast close button):** at 820 the toast is top-centre (356px); from 1024 it is bottom-right, 356px at x 644.
  At every size the "×" is 20x20 and sits 6px outside the card's top-left corner
  (`shots/d-admin-toast-l1024.png`).
- **P-F13 ("1 due" badge):** covers the Pay icon in the bottom bar at 768 and 820 (`shots/d-member-pay-p768.png`). In
  the sidebar the badge sits at the row's end and is fine.
- **P-F15 (text links):** "See all" 41x20 and "More ways to change a meal" 180x22 on the consumer's Home, the brand
  link 127x26 and "Back to the home page" 144x17 outside a kitchen, at all five sizes; the breadcrumb links are 20px
  tall from 1024.
- **P-TODAY-03 (16px checkboxes):** in select mode on Today, 16x16 at all five (`shots/d-admin-today-select-p768.png`).
- **P-F11 (description in the header):** see T-F10.
- **P-F16 (safe areas):** iPads report no side insets, and the bottom inset is applied, so nothing shows; the top inset
  of a standalone install was not measured.

## 3. Pages

### Today (`/w/:slug/today`, admin and cook)

- **T-TODAY-01 (medium).** The roll starts low and each person takes two lines of a wide row. At 1024x768 the first
  person is at y 521 for an admin (493 for a cook) and two of seven people are on the first screen. At 768x1024 a cook
  sees four. Each admin row is 121px tall (a cook's 97px) and 718px wide (874px at 1180): the name and "Eating / Skip"
  on the first line, "Plate" and "Extra" alone on the second. This is the screen a cook keeps open on a tablet in the
  kitchen. It is P-TODAY-01 and P-TODAY-02 at tablet size, where the room is there to fix it without icon buttons.
  Screenshots: `shots/t-admin-money-today-l1024.png`, `shots/t-cook-money-today-p820.png`,
  `shots/t-admin-money-today-p768-full.png`. Cause: `pages/workspace/today/RollRowView.tsx:83-84` (`flex flex-col`)
  and `:198-199` (the actions in their own block); `pages/workspace/today/Daily.tsx:767` (day chips and date),
  `:866` (meal tabs), `:500-570` (menu line, specials, count, plates) and `:626-660` (search and Select), each a row of
  its own. Fix: from a 36rem container (T-F03), draw a row on one line: the name and its plate note, then Plate and
  Extra, then the Eating/Skip toggle (`@xl:flex-row @xl:items-center`, the action block moved into the first line). That
  is about 60px a row. Put the day chips, the date and the meal tabs on one line, and the menu, count and plates on one
  line. A roll of two columns (`@4xl:grid-cols-2`) suits 1180 landscape with the rail of T-F01. On a phone keep
  P-TODAY-02's fix; the two meet at the container width.
- The date picker's 28px days are T-F04.

### People (`/w/:slug/people`, admin)

- **T-PEOPLE-01 (low).** The Eats column wraps "Lunch, Dinner" over two lines at 768 and at 1024 with the sidebar open,
  so most rows are 61px where 45px would do. Name has 237px for the longest name, Roles stacks two badges. Screenshot:
  `shots/t-admin-money-people-p768.png`. Fix: `whitespace-nowrap` on the Eats cell, or write it as "Both" when a person
  eats every service. With T-F01's rail it fits on one line at 1024. The rows open on a tap anywhere, so the 20px name
  links are not a problem here. The inner scroll is T-F06.

### Payments and Pay (`/w/:slug/payments`, all roles)

- The table is wider than its column: T-F05. The action bar in portrait: T-F09. In landscape the table is in a 538px
  box once it has more than about ten payments: T-F06.

### Bills (`/w/:slug/bills`, admin)

- **T-BILLS-01 (low).** A row is the target (a tap opens the bill in a side sheet), but rows are 39px tall on touch.
  The month's figures sit at the left of a 736px card, with 400px empty to their right. Screenshot:
  `shots/d-admin-bills-tip-p768.png`. Cause: `components/ui/table.tsx:70` (`p-2`) with no touch height on clickable
  rows. Fix: in `DataTable.tsx:466-470`, give a row with `onRowClick` `h-11 pointer-fine:h-auto`. Lay the figures out
  in a grid (`grid grid-cols-3`) across the card. The "Projected" tooltip is T-F04. The bill's side sheet is 384px at
  768 and 1024 (`shots/d-admin-bill-sheet-p768.png`), although `Bills.tsx:297` asks for `sm:max-w-xl`: the sheet's own
  `data-[side=right]:sm:max-w-sm` is more specific and wins. The bill fits in 384px, so either drop the class or write
  it as `data-[side=right]:sm:max-w-xl`, as `FormDialog.tsx` does.

### One bill (`/w/:slug/bills/:id`, admin)

- **T-BILL-01 (low).** The bill card is 672px in a 736px column, so its right edge stops 64px short of the "All bills"
  button above it; the title and month are said twice (P-BILLS-01). Screenshot: `shots/d-admin-bill-one-p768-full.png`.
  Cause: `pages/workspace/bills/Statement.tsx:51` (`max-w-2xl`). Fix: either let the card take the column (`max-w-none` on this page) or put the header in the same 672px column.

### Books: Audit (`/books/audit`, admin)

- **T-AUDIT-01 (medium).** From 768 the trail is a table of 39px rows, and the only way to open an entry is the text in
  the Record column: buttons 48x20 ("Holiday"), 44x20 ("Person"), 32x20 ("Price"). The rest of the row does nothing.
  The From and To fields drop to a second row with labels, while the three selects above have none. Screenshot:
  `shots/t-admin-money-books-audit-p768.png`. Cause: `pages/workspace/books/Audit.tsx:390-409` (the `<button>` inside
  the last cell). Fix: make the whole row the target, as DataTable does: `onClick` on the `TableRow` with
  `cursor-pointer` and `h-11 pointer-fine:h-auto`, and keep the button for the keyboard. Put the two dates in the same
  row as the selects, with `aria-label` in place of the visible labels.

### Operator (`/app/operator`, operator)

- **T-OP-01 (low).** The tab row fits at every tablet size, so P-F01 does not show. The Kitchens table is cut at 768
  and 820 (T-F05). The address links in it are 17px tall (177x17 "phone-review-empty-uqfky"). Screenshot:
  `shots/o-op-kitchens-p768.png`. Fix: make the row the target, as T-BILLS-01, and P-OP-01 for the limit.

### Your kitchens (`/app`, `/app?all`)

- **T-PLACES-01 (low).** Two figures sit in a three-column grid, leaving the third column empty (the cards end at x 674
  of 1008 at 1024). Each kitchen is a 992px row that opens only from its "Open" button at the right end. Screenshot:
  `shots/o-places-l1024.png`. Cause: `pages/Places.tsx:165` (`sm:grid-cols-3`) and `:192-236`. Fix: as many columns
  as figures (`sm:grid-cols-2` when there are two), and make the row a stretched link as P-F07 does for lists.

### Other kitchen screens

- Home (admin, money and meals-only): T-F03. Meals, History, Setup (all five tabs), Rules, Holidays, Prices, Menu,
  Corrections, Older months and Your data: nothing beyond the foundations. Their screenshots are
  `shots/t-<role>-<kitchen>-<page>-<viewport>.png`.

## 4. Checked and fine

- **No page scrolls sideways.** `scrollWidth` equals the screen's width on all 49 kitchen states at all five sizes, and
  on Sign in, Join (bad and missing invite), Your kitchens, New kitchen, a bad receipt and all four Operator tabs.
  Wide tables scroll inside their own box (T-F05).
- **Outside a kitchen.** The top bar and the page share one column: `max-w-5xl` (1024px), centred, so at 1180 the brand
  and the H1 both start at x 94. Sign in is a 448px card in the middle, Join, New kitchen and a bad receipt a 576px
  column. The landing page's hero and illustration scale cleanly at 768 and 1024.
- **Controls in the page.** Buttons, inputs, selects, toggles, the sort buttons in table headers (44px) and the row-menu
  buttons (44x44) are touch-sized at every tablet size. The sidebar's rows are 231x44 expanded and the sidebar trigger
  44x44.
- **Dialogs and sheets.** Default dialogs are 512px and centred, wide ones 768px (apart from T-F07). Their footers stay
  in view at all five sizes. Rules (576px) and an audit entry and a bill (384px) open as side sheets of the right size.
  The "Close December 2026" confirmation is 384px and centred. In portrait no centred form scrolls, apart from New menu
  and Change prices (a 767px window at 768, 911px at 820).
- **Row menus** open beside their button, inside the screen, at all sizes. Their item height is P-F05.
- **Toasts** appear under the top bar at 820 and bottom-right from 1024, clear of the sidebar and the bars. The close
  button is P-F12.
- **Hub tabs.** Setup's and Books' tab strips fit without scrolling at every tablet size, and their tabs are 44px tall.
- **Select mode on Today.** The selection bar sticks above the bottom bar in portrait and to the bottom of the screen
  in landscape, and its buttons are 44px.
- **Dark theme.** At 1024x768 (18 admin screens) and 768x1024 (7 consumer screens) the layout is the same as in light,
  and the active sidebar row, the bottom bar's marker, badges, table borders and the table's edge shadow stay legible.
- **Rules page.** Its rule cards are two columns from 768, and the region cards three; both read well.

## 5. Not covered, and why

- **Real iPads and WebKit.** Everything was measured in Chromium's emulation with an iPad user agent. Not seen: Safari's
  toolbars and their effect on `dvh`, the on-screen keyboard over a centred dialog (T-F10), a hardware keyboard's ⌘K
  (it was checked by code only), Apple Pencil hover, and pinch-zoom.
- **Split View, Slide Over and Stage Manager.** These give windows from about 320px to 980px wide on a tablet. Below 768
  they fall under the phone review; between, under T-F01 and T-F02. No window sizes were tried beyond the five.
- **Android tablets.** A 712x1138 portrait size (Galaxy Tab S4) was in the stopped run's list; it is below 768, so it
  gets the phone layout, and was not re-measured.
- **A large kitchen.** The review kitchens have 6 to 10 people and up to 51 audit entries. T-F06 is reasoned from the
  table's height cap, not seen with 40 rows.
- **Head office** (`/app/org/:id`), **join with a valid invite**, **Copy setup**, **AI agent keys**, and Move or Delete
  past their first step: as in the phone review, they need data or accounts the review does not have.
- **A toast at 768.** The step that raises one ("Share receipt" on a bill) timed out at 768; it was measured at 820,
  1024, 1180 and 1024 portrait.
- **Text at 200% and very long kitchen names.** The sidebar cuts "Phone review money kitchen" to 159px with an ellipsis,
  which is by design; nothing larger was tried.
- **Side effects of the review.** No data was changed. The run browsed the phone review's kitchens as
  `m-admin@example.org`, `m-cook@example.org` and `m-member@example.org`, opened forms and confirmations and closed them
  with Escape, and copied a bill summary to the clipboard. It signed in once as the operator (`you@example.com`) to read
  the Operator page. The earlier, stopped tablet run had signed in `t-admin`, `t-cook`, `t-member` and one
  `t-fresh…@example.org` account through the development sign-in; its kitchen seeding never ran (only the operator may
  start a kitchen on this instance), so no "Tablet review" kitchen exists.
