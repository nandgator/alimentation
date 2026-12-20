# Layout review: phones

This review covers the layout of the web app (`apps/web`, branch `build`, commit `3ec3dad`) on phones. Tablets are
reviewed separately.

**How it was done.** Playwright (Chromium) with `isMobile` and `hasTouch` on, so `(pointer: coarse)` matched, at
320x568, 360x780, 390x844, 430x932 and a landscape phone at 844x390. Every kitchen screen in
`apps/web/src/pages/workspace/sections.ts` was opened for an admin, a cook and a consumer, in a kitchen that tracks
money and one that does not, empty and with data (61 screen states at each of the five sizes). Every screen was measured
(`scrollWidth` against `clientWidth`, bounding boxes, computed padding, the size of every control) and shot at 320
and 390. The dialogs, side sheets, row menus and confirmations each screen opens were opened at 320x568 and in
landscape. A dark pass was taken at 390 on seven screens. The causes were then read in the code.

**Where the evidence is.** Screenshots and scripts are in the session scratchpad,
`/tmp/claude-1000/-home-joe-dev-alimentation/32cd6150-33b8-42e6-b052-f20bba8f047f/scratchpad/layout-review/phone/`.
Below, `shots/…` and `crops/…` are relative to that folder. A screenshot ending `-full` is a full-page capture. In such
a capture the fixed bottom bar is drawn where the first screen ends, in the middle of the page. That is an artefact of
the capture, not a fault of the page.

**Severity.** High: broken or unusable. Medium: clearly wrong or awkward. Low: polish.

**Counts.** 2 high, 18 medium, 12 low.

## 1. Summary: the changes that would help most, in order

1. **Make every tab row one scrolling strip** (P-F01, P-F03, P-F04). The Operator page's tab row is wider than the
   column at 320, 360 and 390. The page becomes 407px wide, and the top bar no longer spans the page. Payments hides its
   selected tab. One `ScrollTabs` component would fix the whole class: it scrolls inside the column, fades the edge that
   has more, brings the active tab into view, and makes each tab 44px tall on touch.
2. **Keep room for the fixed page action** (P-F02). On Payments and Pay, the last 45px of the page (the count and the
   total) can never be scrolled out from under "Record a payment" or "I paid".
3. **Fix touch sizes in the primitives** (P-F04 to P-F07). Row-menu items are 28px tall, small toggles 36px and line
   tabs 37px. On a phone, the tappable part of a list row is only its text, 21px tall on Bills. All four are one-line
   fixes in `components/ui`.
4. **Rework the DataTable phone row** (P-F07, P-F08). The whole card should open the row. The figure and the badge
   should not take a 150px column that wraps names over four lines.
5. **Compact Today** (P-TODAY-01 to P-TODAY-03). At 320 the roll starts below the first screen, each person takes 88px,
   and the selection checkboxes are 16px.
6. **Treat a short landscape screen as a phone** (P-F09). At 844x390 the bars take 31% of the height, and 46% on
   Payments. Dialogs become centred boxes whose body scrolls in a 184px window.
7. **Free the body of a sheet** (P-F11, P-F10). On a phone, move a sheet's description into its scrolling body. The
   Rules sheet keeps only 287px of 568 for the form. Give the alert dialog the same 16px side margin as the dialog.
8. **Rework three wide screens** (P-PEOPLE-01, P-AUDIT-01, P-DATA-01). On People, show "What each role can do" as a list
   on phones; as a 4-column table it makes the page 6,364px tall at 320. Put Audit's five filters behind one button. Let
   the "Where to" toggle on Your data wrap inside its card.
9. **Fix two shell details** (P-F12, P-F13). The toast's close button hangs off the card's corner. The "1 due" badge
   covers the Pay icon.

## 2. Foundations

### P-F01 Line tab rows do not scroll and widen the whole page

- **Severity:** high.
- **Viewports:** 320, 360, 390 (portrait). Fits at 430 and in landscape.
- **What is wrong:** This is the owner's example. On the Operator page the four tabs measure 390px, in a column that is
  288px wide at 320. The tab list is `overflow-x: visible`, so the tabs push the document to `scrollWidth` 407px at 320,
  and to 406px at 360 and 390. The header stays as wide as the screen (320, 360, 390). So the page scrolls sideways.
  Scrolled, or zoomed out by the browser, the top bar ends at 320px and leaves an empty band on the right. The avatar
  then sits short of the page's right edge (avatar right edge 304, page 407). "Settings" starts at x 319 and ends
  at 406. All four Operator tabs show it. The `expectNoSidewaysScroll` check in `apps/web/e2e/support.ts` would catch
  it, but no sweep opens the Operator page at a phone width.
- **Screenshots:** `shots/op2-kitchens-se-full.png` (the band right of the top bar, the tab row past the column),
  `shots/op-people-i390.png` ("Settings" cut at the right edge), `shots/op-settings-se-full.png`.
- **Cause:** `apps/web/src/pages/Operator.tsx:737-754` gives `TabsList` `w-full justify-start` and each `TabsTrigger`
  `flex-none px-4`, with no overflow. The line variant in `apps/web/src/components/ui/tabs.tsx:17-23` never scrolls.
  Today (`today/Daily.tsx:868`) and Payments (`payments/Payments.tsx:291`) add `overflow-x-auto` by hand, so they
  scroll. Operator does not.
- **Fix:** Build one `ScrollTabs` wrapper in `components/app/` from the strip in `shell/HubTabs.tsx:53-78`. It needs:
  `-mx-4 px-4 overflow-x-auto overscroll-x-contain [scrollbar-width:none]`, a `min-w-max` row inside, the
  scroll-into-view effect of `HubTabs.tsx:36-46`, and the edge fade of P-F03. Use it for Operator, Payments, Today's
  meal tabs, the person page and the hubs. Until then, add `max-w-full overflow-x-auto` to the line variant in
  `tabs.tsx:22`. Add `/app/operator?tab=…` at 320 and 390 to an e2e sweep that calls `expectNoSidewaysScroll`.
- **Pages:** Operator (Kitchens, People, Organisations, Settings). It also guards every other tab row.

### P-F02 A fixed page action hides the end of the page

- **Severity:** high.
- **Viewports:** all portrait; landscape too (P-F09).
- **What is wrong:** On Payments the primary action is a bar fixed just above the bottom bar, about 61px tall with its
  padding. The page reserves room only for the bottom bar. At 320x568, scrolled to the end, the action bar's top is at y
  443 and the last line of content ends at y 488. The last 45px never come into view: the bottom of the last payment and
  "2 payments · Total ₹4,300.00" stay behind the button. A consumer's Pay page has the same bar ("I paid").
- **Screenshot:** `shots/p-pay-bottom-se.png` (scrolled to the end; the total is under "Record a payment").
- **Cause:** `apps/web/src/pages/workspace/payments/Payments.tsx:62` (`fixed inset-x-0 bottom-[var(--bottom-bar)]`).
  `shell/shell.css:57-59` and `shell/PhoneShell.tsx:133` pad `main` by `var(--bottom-bar) + 1rem` only.
  `scroll-padding-bottom` (`shell.css:63`) does not count the action bar either, so a focused control can land under it.
- **Fix:** Mark the bar `data-page-action` and add to `shell.css`:
  `.phone-shell:has([data-page-action]) { --page-action: 3.75rem; }` and
  `.phone-shell > main { padding-bottom: calc(var(--bottom-bar) + var(--page-action, 0px) + 1rem); }`. Add
  `var(--page-action, 0px)` to `scroll-padding-bottom` in the same way. Any later fixed action then gets the room for
  free.
- **Pages:** Payments (admin, cook), Pay (consumer).

### P-F03 Scrolling tab rows hide the selected tab and give no sign that there is more

- **Severity:** medium.
- **Viewports:** 320 and 360 for Payments; every phone width for the hub strips.
- **What is wrong:** The Payments tabs measure 354px in a 288px strip at 320 (328px at 360). "Disputed" is cut mid-word,
  and "All" is off-screen with no fade. When "All" is the open tab (`?tab=all`) it stays off-screen: only 10px of its
  underline shows at the right edge. The hub strips (Setup, Books) fade the right edge and scroll the active tab in, but
  they do not fade the left edge. Once scrolled, the first tab is cut flush at x 0: "at you serve" on Rules,
  "Corrections" on Audit.
- **Screenshots:** `shots/d-admin-pay-all-se.png`, `shots/k-admin-money-payments-se-full.png`,
  `shots/k-admin-empty-payments-se.png`, `shots/k-admin-money-setup-rules-se-full.png`, `crops/audit-top-se.png`.
- **Cause:** `payments/Payments.tsx:289-297` scrolls but neither fades nor scrolls the active tab into view.
  `shell/HubTabs.tsx:56` masks only the right edge (`linear-gradient(to_right,black_calc(100%-2rem),transparent)`).
- **Fix:** In `ScrollTabs` (P-F01), set `data-start` and `data-end` from `scrollLeft` on scroll and on resize. Mask the
  left 2rem when `scrollLeft > 0` and the right 2rem when the strip is not at its end. Run the HubTabs scroll-into-view
  on mount and whenever the value changes. Add `scroll-padding-inline: 1rem` so the active tab never sits flush against
  an edge.
- **Pages:** Payments (all roles), Setup and Books hubs, Today meal tabs, the person page.

### P-F04 Line tabs are 37px tall on a touch screen

- **Severity:** medium.
- **Viewports:** all.
- **What is wrong:** The tabs of the line variant measure 37px tall: Operator (90x37 and the rest), Today's Lunch and
  Dinner (73x37, 76x37). The design rule is 44 by 44 (`docs/site/docs/design/foundations.md:155-156`). Payments
  overrides the padding and reaches 43px.
- **Screenshot:** `shots/d-admin-today-fri-se.png` (Lunch and Dinner).
- **Cause:** `components/ui/tabs.tsx:17`: the list is `h-11` with `p-[3px]`, and the trigger (`tabs.tsx:51`) is
  `h-[calc(100%-1px)]`, so 44 − 6 − 1 = 37.
- **Fix:** In `tabs.tsx`, give the line variant `p-0` (`data-[variant=line]:p-0`), and give the trigger
  `min-h-11 pointer-fine:min-h-9` for the line variant.
- **Pages:** Operator, Today, any line tabs.

### P-F05 Row-menu items are 28px tall on a touch screen

- **Severity:** medium.
- **Viewports:** all.
- **What is wrong:** Every row's "⋯" menu opens items 152x28: Edit, Invite and Disable on People; Plate, Edit and Retire
  on What you serve; Withdraw and Dispute on Payments. They sit 0px apart, so a slip picks the neighbour. Disable is the
  destructive one, right under Invite.
- **Screenshot:** `shots/d-admin-people-rowmenu-se.png`.
- **Cause:** `components/ui/dropdown-menu.tsx:88` (`DropdownMenuItem`: `px-1.5 py-1 text-sm`, no minimum height). The
  same goes for the sub-trigger and the checkbox and radio items at `:113`, `:162` and `:198`.
- **Fix:** Add `min-h-11 pointer-fine:min-h-8 px-3 pointer-fine:px-1.5` to the four item classes. A further step is to
  open row actions as a bottom sheet below 768px, like the More sheet.
- **Pages:** People, What you serve, Holidays, Payments, Month end, Corrections, Operator kitchens: every DataTable with
  row actions.

### P-F06 The small toggle size is 36px on a touch screen

- **Severity:** medium.
- **Viewports:** all.
- **What is wrong:** People's filter chips (All, Consumers, Cooks, Admins, Disabled) are 36px tall. Every other size of
  every control is 44px under a finger.
- **Screenshot:** `crops/people-se-top.png`.
- **Cause:** `components/ui/toggle.tsx:16`: size `sm` is `h-9 min-w-9 pointer-fine:h-7`, where the other sizes are
  `h-11 … pointer-fine:h-9`. It is used at `pages/workspace/people/People.tsx:175-180` (`size="sm"`).
- **Fix:** Make `sm` `h-11 min-w-11 pointer-fine:h-7 pointer-fine:min-w-7`.
- **Pages:** People (all kitchens).

### P-F07 On a phone, only the text of a list row opens it

- **Severity:** medium.
- **Viewports:** below 768px.
- **What is wrong:** Where a DataTable row opens something, the phone card is 60–90px tall but the button inside it
  wraps only the title and description. On Bills a one-line row's button is 193x21 at 320 (263x21 at 390). The padding,
  the empty space and the amount on the right do nothing. On People the button is 132x42 at 320, in a card 290px wide.
- **Screenshot:** `shots/k-admin-money-bills-se-full.png` (each card; only the name opens the bill).
- **Cause:** `components/app/DataTable.tsx:363-375` puts the `<button>` inside `ItemContent`, not over the `Item`.
- **Fix:** Give the `Item` `relative`, and the button `after:absolute after:inset-0 after:rounded-lg after:content-['']`
  (a stretched link). Give `ItemActions` `relative z-10`, so its menu and buttons stay on top.
- **Pages:** Bills, People, and any other `onRowClick` table.

### P-F08 On a phone, a row's figure and badge squeeze its name

- **Severity:** medium.
- **Viewports:** 320 to 390.
- **What is wrong:** Phone rows put the trailing content (the amount over the badge) and the menu in a column beside the
  title. That column is about 150px of a 288px card at 320. "Nisha Venkataraman-Subramaniam · Dec 2026" breaks over four
  lines, and "Bank transfer · 19 Dec 2026" over two. On Month end "₹2,500 claimed, not decided" breaks. On the
  Operator's kitchens the address takes two lines, and the limit is cut to "463 / 1000000000…".
- **Screenshots:** `shots/k-admin-money-payments-se-full.png`, `shots/k-admin-money-books-month-end-se-full.png`,
  `shots/op2-kitchens-se-full.png`.
- **Cause:** `components/app/DataTable.tsx:357-391` (`Item` is `flex-wrap items-center`, with `ItemContent` and
  `ItemActions` side by side). In `payments/ClaimsTable.tsx:154-159` the trailing part stacks the amount, the badge and
  a confirm button.
- **Fix:** Give the `mobile` spec of DataTable a `figure` slot and a `badge` slot. Draw the title and the figure on one
  line (`flex justify-between gap-3`, figure `shrink-0 tabular-nums`). Put the description and the badge on the next
  line. Pin the menu to the top right (`self-start`). Keep the trailing column only for a button.
- **Pages:** Payments (all roles), Month end, Holidays, People, Operator kitchens.

### P-F09 A landscape phone loses half its height to bars and gets desktop dialogs

- **Severity:** medium.
- **Viewports:** 844x390.
- **What is wrong:** The shell keeps its phone bars below 1024px, but dialogs and tables switch to their desktop form at
  768px wide. On a landscape phone that gives both bars and desktop forms. The top bar (56px) and the bottom bar (64px)
  take 120 of 390px (31%), and Payments' fixed action takes 61px more (46%). On People the table header shows but not
  one row. Forms open as centred dialogs, `max-h-[92dvh]` = 359px, whose body scrolls in a window of 184–232px (Record a
  payment, Add an item, New menu, Change prices, I paid, Skip a meal). The Rules side sheet scrolls in 170px. Tables
  replace the lists, and their name links are 20–22px tall (People "Janvi" 32x20, Bills 22px, Audit 20px).
- **Screenshots:** `shots/k-admin-money-payments-land.png`, `shots/k-admin-money-people-land.png`,
  `shots/d-admin-pay-record-land.png`.
- **Cause:** `hooks/use-media-query.ts:19` (`useIsNarrow` is `(max-width: 767px)` only). It is used by
  `components/app/FormDialog.tsx:123,247` and `components/app/DataTable.tsx:175`. Both bars have fixed heights in
  `shell/shell.css:55` and `shell/PhoneShell.tsx:87`.
- **Fix:** Make `useIsNarrow` `(max-width: 767px), (max-height: 500px) and (pointer: coarse)`, so a landscape phone gets
  bottom sheets and lists. In `shell.css`, under `@media (max-height: 500px)`, let the top bar scroll away
  (`position: static`), and lower the bottom bar to 3rem with the label beside the icon (`--bottom-bar: 3rem`). Draw the
  Payments action in the page header when the height is short.
- **Pages:** all kitchen screens and dialogs in landscape.

### P-F10 Alert dialogs touch both edges of a 320px screen

- **Severity:** medium.
- **Viewports:** 320.
- **What is wrong:** A confirmation measures 320px wide at x 0 on a 320px screen: no side margin, and its rounded
  corners run off the edges. At 360 and up it is 320px wide and centred.
- **Screenshot:** `shots/d-admin-close-confirm-se.png` (Close December 2026).
- **Cause:** `components/ui/alert-dialog.tsx:46` (`w-full … data-[size=default]:max-w-xs data-[size=sm]:max-w-xs`).
  `max-w-xs` is 20rem, which is the whole screen. `DialogContent` has `max-w-[calc(100%-2rem)]`
  (`components/ui/dialog.tsx:51`).
- **Fix:** Replace both `max-w-xs` with `max-w-[min(20rem,calc(100%-2rem))]`.
- **Pages:** every confirmation (`ConfirmAction`, "Discard changes?" in `FormDialog.tsx:221-243`): close or reopen a
  month, disable a person, retire an item, delete or move a kitchen.

### P-F11 A sheet's description takes the room of its form

- **Severity:** medium.
- **Viewports:** 320 to 390 portrait.
- **What is wrong:** A phone form is a full-height bottom sheet with its title, description and footer fixed. A long
  description stays on screen the whole time. "Change the rules" at 320x568 has a 204px header (seven lines of
  description) and a 287px scroll area, 51% of the screen. New menu, Import people and the Region sheet lose 124px.
- **Screenshots:** `shots/d-admin-rules-change-se.png`, `shots/d-admin-menu-new-se.png`.
- **Cause:** `components/app/FormDialog.tsx:254-259` renders the `SheetDescription` inside the fixed `SheetHeader`.
- **Fix:** When `narrow`, render the description as the first child of the scrolling body
  (`<p className="mb-4 text-sm text-muted-foreground">`) and keep it in the header as `sr-only` for the accessible
  description. The fixed header is then the title and the close button, about 56px.
- **Pages:** Rules, Region, New menu, Change prices, Add an item, Import people, Add a person, Record a payment, I paid,
  Add a holiday, Corrections.

### P-F12 The toast's close button hangs off the card and is 20px

- **Severity:** medium.
- **Viewports:** all phone widths.
- **What is wrong:** A toast's "×" sits on its top-left corner, half outside the card (computed `left: 0`,
  `transform: translate(-7px, -7px)`). It measures 20x20. `shell.css` means to put it inside the top-right corner.
- **Screenshot:** `shots/p-toast-se.png`.
- **Cause:** The override in `shell/shell.css:80-95` has the same specificity as sonner's own rule. Sonner injects its
  stylesheet after the app's (it was last in `document.styleSheets`), so sonner wins. `shell.css` is also imported only
  by `shell/WorkspaceShell.tsx:23`, so pages outside a kitchen (Operator, Your kitchens) never load the override.
- **Fix:** Set sonner's own variables in the toaster's `style` in `components/ui/sonner.tsx:35-42`:
  `--toast-close-button-start: unset`, `--toast-close-button-end: 0.25rem` and `--toast-close-button-transform: none`.
  Move the remaining rules to `theme.css`, so every page has them, and give the button `size-11` under
  `(pointer: coarse)`.
- **Pages:** every toast.

### P-F13 A word badge in the bottom bar covers its icon

- **Severity:** medium.
- **Viewports:** all.
- **What is wrong:** A consumer's Pay item shows the badge "1 due". The badge is 40px wide and its right edge sits 16px
  past the icon's right edge, so it covers most of the banknote icon. A number badge ("3") is fine.
- **Screenshots:** `shots/k-member-money-meals-se-full.png`, `shots/dark-member-home-i390.png`.
- **Cause:** `shell/PhoneShell.tsx:158` (`absolute -top-2 -right-4 min-w-4 … whitespace-nowrap`): the badge's width
  follows its text.
- **Fix:** Keep the visible badge numeric ("1") and move the word into the `sr-only` text that is already there. If the
  word must show, anchor the badge's left edge instead (`left-[calc(100%-0.25rem)] -top-2`) and cap it at `max-w-10`.
- **Pages:** Pay (consumer), on every screen.

### P-F14 Empty states are too tall for a phone

- **Severity:** low.
- **Viewports:** 320 to 390.
- **What is wrong:** An empty state is at least 240px tall with 56px of padding above and below. On an empty Payments at
  320, the box's last lines go under the fixed action bar. On Today when the kitchen is closed, the second action ("Next
  working day") is under the bottom bar on the first screen.
- **Screenshots:** `shots/k-admin-empty-payments-se.png`, `shots/k-admin-money-today-se.png`.
- **Cause:** `components/app/EmptyState.tsx:26` (`min-h-60 border px-6 py-14`).
- **Fix:** `min-h-0 px-4 py-8 sm:min-h-60 sm:px-6 sm:py-14`.
- **Pages:** every empty list.

### P-F15 Text links used as actions are 17–26px tall

- **Severity:** low.
- **Viewports:** all.
- **What is wrong:** "See all" on a consumer's Home is 41x20. "More ways to change a meal" is 180x22. "Entries after
  close in Rules" on Month end is 166x17. "Change" beside Region on New kitchen is 47x21. The brand link in the top bar
  outside a kitchen is 127x26.
- **Screenshot:** `shots/k-member-money-home-se-full.png`.
- **Cause:** `pages/workspace/home/ConsumerHome.tsx:705` and `:421` (`h-auto … p-0`),
  `pages/workspace/books/MonthEnd.tsx:319`, `pages/outside/Layout.tsx:102-108`.
- **Fix:** Give links that stand alone `inline-flex min-h-11 items-center`. Give links inside a sentence `py-3 -my-3`,
  which grows the hit area without moving the text.
- **Pages:** consumer Home, Month end, New kitchen, every page outside a kitchen.

### P-F16 No side or top safe-area insets

- **Severity:** low. It is shown by measurement only: the emulator does not draw a notch.
- **Viewports:** landscape on a phone with a notch; the top in a standalone install.
- **What is wrong:** `index.html:5` asks for `viewport-fit=cover`, so the page runs under the notch and the rounded
  corners. With insets of 47px left and right emulated (`Emulation.setSafeAreaInsetsOverride`), `env()` gives 47px, but
  the first top-bar button stays at x 8 and the page title at x 16, under the notch. The design says the top bar has
  "the safe-area inset at the top" (`docs/site/docs/design/foundations.md:161`). Only the bottom inset is applied.
- **Screenshot:** `shots/p-safe-land.png` (positions measured, notch not drawn).
- **Cause:** `shell/PhoneShell.tsx:87` (header `h-14 px-2`), `:133` (main `px-4`) and `:139` (bottom bar `px-1`), and
  `pages/outside/Layout.tsx:101` and `:127`.
- **Fix:** Header: `h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)]`, plus
  `pl-[max(0.5rem,env(safe-area-inset-left))]` and the same on the right. Main and the outside layout:
  `px-[max(1rem,env(safe-area-inset-left))]` and the right. Bottom bar: the same left and right. Full-height form sheets
  (`FormDialog.tsx:251`): `pt-[env(safe-area-inset-top)]`. Add the top inset to `scroll-padding-top` in `shell.css:62`.
- **Pages:** all.

### P-F17 Bottom sheets have different heights for the same kind of form

- **Severity:** low.
- **Viewports:** portrait.
- **What is wrong:** Most forms are full-height sheets with the footer fixed. "Join a special" stops 26px short of the
  top, and its day chips wrap into three rows with "Sat 26" alone on the last. The cook's "Change a plate" starts at
  y 71. The look of the shell changes from one form to the next.
- **Screenshot:** `shots/d-member-meals-special-se.png`.
- **Cause:** These forms build their own `SheetContent` instead of going through `FormDialog`'s narrow branch
  (`FormDialog.tsx:247-263`).
- **Fix:** Route them through `FormDialog`, or give them its `h-dvh max-h-dvh` and fixed footer. Lay the day chips out
  in a `grid grid-cols-4 gap-2`.
- **Pages:** consumer Meals (Join a special), cook Meals (Change a plate).

## 3. Pages

### Operator (`/app/operator`, operator)

- **P-OP-01 (low).** Kitchens tab rows show the byte limit as a raw, cut number ("pg-database · 463 / 1000000000…"). The
  limit should be in words ("463 B of 1 GB"). Screenshot: `shots/op2-kitchens-se-full.png`. Cause: the row's description
  in `pages/Operator.tsx` (`KitchensTab`). The tab row's overflow is P-F01 and the row layout is P-F08.

### Your kitchens and New kitchen (`/app`, `/app?all`, `/app/new`)

- **P-NEW-01 (low).** "Meals are served on" lays out seven day toggles 38px wide at 320 (44px tall). The Rules sheet has
  the same row. Screenshots: `shots/new-kitchen-se-full.png`, `shots/d-admin-rules-change-se.png`. Cause: the
  `ToggleGroup` in `pages/NewKitchen.tsx:418-430` and in the rules form, `w-fit` with `spacing`. Seven 44px toggles need
  308px plus gaps, more than the 288px column at 320. Fix: below 360, lay the days out in two rows
  (`grid grid-cols-4 gap-2`, items `w-full`), which gives 66px toggles; from 360, keep one row of seven.

### Home, admin (`/w/:slug`)

- **P-HOME-01 (medium).** The three figures (Owed, Collected, Eating today) are three full-width cards, each 112px tall,
  so "Needs you" starts below the first screen at 320 (y about 500 with the bar at 504). The meals-only Home has the
  same three cards. Screenshots: `shots/k-admin-money-home-se-full.png`, `shots/k-admin-meals-home-se-full.png`. Cause:
  `pages/workspace/home/AdminHome.tsx:47` (`grid gap-3 sm:grid-cols-3`). Fix: `grid grid-cols-2 gap-3`, the first figure
  `col-span-2`, and less padding on phones (`p-4`). That saves about 120px.

### Today (`/w/:slug/today`, admin and cook)

- **P-TODAY-01 (medium).** At 320 the roll starts below the first screen. Above it are the title, "Log a change", the
  day chips (the date picker wraps to a second row at 320 to 390), the meal tabs, the menu line, "Add a special", the
  count, the plates line, the search and "Select". The first person is at y 663 for a cook and lower for an admin.
  Screenshots: `shots/d-admin-today-fri-se.png`, `shots/d-cook-today-fri-se-full.png`. Cause:
  `pages/workspace/today/Daily.tsx:767-795` (chips and date in a wrapping row) and `:860-880`. Fix: put the day chips
  and the date in one scrolling row (`flex-nowrap overflow-x-auto`, the date as a 44px icon button). Put the meal tabs
  and "Add a special" on one line. Merge the count and the plates into one line. Put search and Select on one line
  (`grid grid-cols-[1fr_auto]`).
- **P-TODAY-02 (medium).** Each row takes two lines: the name and its state, then "Plate" (and "Extra" for an admin) on
  a line of their own. That makes 88px per person, so seven people take 616px. Screenshots:
  `shots/d-cook-today-fri-se-full.png`, `shots/dark-today-i390.png`. Cause:
  `pages/workspace/today/RollRowView.tsx:83-84` (`flex flex-col gap-2`, actions in a second block at `:199`). Fix: put
  the plate and extra actions in the row's trailing area as 44px icon buttons with `aria-label`, or in a row menu. Use
  the second line only when the plate differs.
- **P-TODAY-03 (medium).** In select mode, each person's checkbox is 16x16, and the name beside it is not part of the
  target. Screenshot: `shots/p-today-select-se.png`. Cause: `pages/workspace/today/RollRowView.tsx:86-90`. Fix: wrap the
  row's first line in a `<label>` with `min-h-11`, or give the checkbox a `size-11` hit area (`relative` with an
  `after:absolute after:-inset-3.5`).
- **P-TODAY-04 (low).** A closed day is a struck-through chip ("~~Today~~", "~~Tomorrow~~"). The selected chip, struck
  through and in white on blue, is hard to read. Screenshot: `shots/k-admin-money-today-se.png`. Fix: a muted chip with
  a small "closed" dot, and the reason in the description.

### People (`/w/:slug/people`, admin)

- **P-PEOPLE-01 (medium).** "What each role can do" is a 4-column table in a 288px column. Its first column is about
  80px wide, so every action breaks one or two words per line, with eight to fourteen lines per row. The table also
  scrolls sideways inside itself (424px in 286px). The page is 6,364px tall at 320, most of it this table. Screenshots:
  `crops/people-se-roles.png`, `shots/k-admin-money-people-se-full.png`. Cause:
  `pages/workspace/people/RoleMatrix.tsx:51-90`, a plain `Table` with no phone form. Fix: below `sm`, render each action
  as a list item: the text, then one line of three small badges ("Admin ✓ · Cook — · Consumer own"). Keep the section in
  an `Accordion` closed by default on phones.
- **P-PEOPLE-02 (low).** "Export CSV" takes a row of its own under the filter chips at 320 to 430. Screenshot:
  `crops/people-se-top.png`. Cause: `People.tsx:174` (`flex flex-wrap … justify-between`). The chips row is
  `max-w-full`, so the button always wraps. Fix: move Export into the header's actions, after Import, or make it an icon
  button at the end of the search row.

### A person (`/w/:slug/people/:id`, admin)

- **P-PERSON-01 (low).** Details and the month card put each label on one line and its value on the next, so five facts
  take ten lines. Screenshot: `shots/d-admin-person-se-full.png`. Cause: `pages/workspace/people/PersonPage.tsx:82`
  (`grid … sm:grid-cols-[10rem_1fr]`, one column below 640). Fix: `grid-cols-[auto_1fr] gap-x-4`, label left and value
  right, from 320.

### Payments and Pay (`/w/:slug/payments`, all roles)

- The fixed action hides the end of the page: P-F02. The tabs hide "All": P-F03. The rows wrap: P-F08. Landscape: P-F09.

### Bills and one bill (`/w/:slug/bills`, `/bills/:id`, admin)

- The row's tap area is P-F07.
- **P-BILLS-01 (low).** A bill says its person and month twice, in the page header ("Janvi, Bill for Dec 2026") and
  again at the top of the card. Its "All bills" button repeats the back arrow in the top bar. Together they push the
  table 200px down at 320. Screenshot: `shots/d-admin-bill-one-se-full.png`. Fix: on a phone, drop the card's own title
  block and the "All bills" button (the top bar's back arrow does it).

### Setup: Menu (`/setup/menu`, admin)

- **P-MENU-01 (low).** In the New menu sheet, the "Remove Chapati" and "Remove Bhakri" chips are 24x24. Screenshot:
  `shots/d-admin-menu-new-se.png` (scrolled further down). Fix: a 44px hit area on the chip's remove button
  (`relative after:absolute after:-inset-2.5`). The sheet's header is P-F11.

### Books: Audit (`/books/audit`, admin)

- **P-AUDIT-01 (medium).** The search, three dropdowns (they wrap to two rows) and two date fields fill the first screen
  at 320. The first entry is near y 600. Screenshot: `crops/audit-top-se.png`. Cause:
  `pages/workspace/books/Audit.tsx:256-324`. Fix: below 768, keep the search and put the rest behind one "Filters"
  button. It opens a bottom sheet and shows a count when filters are set.

### Books: Your data (`/books/data`, admin)

- **P-DATA-01 (medium).** In the Danger zone at 320, the "Where to" toggle ("My own database", "My own instance")
  measures about 270px in a card whose content box is 256px. "My own instance" runs past the card's padding to its red
  border. The connection-string hint ("postgres://user:password@host/database?sslmode=require") runs to the border too.
  Screenshot: `crops/data-danger-se.png`. Cause: `pages/workspace/books/YourData.tsx:258-272` (the `ToggleGroup` is
  `w-fit flex-row` with `whitespace-nowrap` items) and `:289` (an unbreakable description). Fix: a `ToggleGroup` with
  `w-full` and `flex-1 min-w-0 whitespace-normal` items (or `flex-wrap`), and `[overflow-wrap:anywhere]` on the hint.

### Meals, consumer (`/meals`)

- **P-MMEALS-01 (low).** Four full-width action buttons (Skip a meal, Change a plate, Add an extra, Join a special) take
  400px before the first entry at 320. Screenshot: `shots/k-member-money-meals-se-full.png`. Fix:
  `grid grid-cols-2 gap-2` with the primary first, which saves about 110px.

### Home, consumer (`/w/:slug`)

- The links are P-F15 and the bottom-bar badge is P-F13. The layout is otherwise sound at every size:
  `shots/k-member-money-home-se-full.png`.

## 4. Checked and fine

- **No sideways scroll inside a kitchen.** `scrollWidth` equals `clientWidth` on all 61 kitchen screen states, at all
  five sizes, for all three roles, in money, meals-only and empty kitchens. Outside a kitchen, only the Operator page
  overflows (P-F01). Sign in, the name step, join, a bad invite, not found, Your kitchens and New kitchen fit at every
  size.
- **Gutters and column.** The page gutter is 16px on both sides everywhere (`main` padding `16px 16px`), and the top bar
  spans the column inside a kitchen. Cards, lists and fields line up on the same 16px edge.
- **Controls.** Buttons, inputs, selects and default toggles are 44px under a finger and 36px under a mouse, as
  `foundations.md:155` says. The kitchen and account buttons in the top bar are 44x44. Each bottom-bar item is 48px tall
  and at least 62px wide (five items at 320).
- **Form sheets.** Below 768px every `FormDialog` is a full-height bottom sheet. Its body scrolls, and the footer
  (Cancel beside the primary) stays in view with the bottom inset. Checked: Add a person, Import, Record a payment, I
  paid, Skip a meal, Change a plate, Add an extra, Add an item, New menu, Change prices, Change the rules, Region, Add a
  holiday, Corrections, Mark the kitchen off.
- **Shell sheets.** More, Kitchens and Account are bottom sheets of at most 85svh, with a handle, a 44px close button
  and 48px rows. In landscape they scroll.
- **Row menus.** They open inside the screen, within `min(22rem, 92vw)`, flipped above the row when there is no room
  below. Their item height is P-F05.
- **Toasts.** On a phone they appear top-centre, under the top bar, 288px wide at 320 with 16px margins. They cover
  neither the bottom bar nor a sheet. Their close button is P-F12.
- **Hub strips.** Setup and Books scroll inside the column, fade on the right, and bring the active tab into view. Their
  left edge is P-F03.
- **Tables become lists** below 768px everywhere checked, and the amounts stay right-aligned with tabular figures.
- **Dark theme.** Admin Home, People and Add a person, Payments, Today, Month end, consumer Home and the Operator page
  have the same layout as in light. Text, borders, badges and the active-tab marker stay legible.
- **Empty kitchens.** The setup checklist, "Needs you", "Nothing waiting" and the Payments empty state lay out cleanly,
  apart from P-F14.

## 5. Not covered, and why

- **Tablets** (768–1023px). They are reviewed separately.
- **Real phones and WebKit.** Everything here was measured in Chromium's mobile emulation. Not seen: Safari's collapsing
  toolbar and its effect on `dvh` and `svh`, the on-screen keyboard over a bottom sheet's footer, and pinch-zoom.
- **Safe areas** were emulated through CDP, and only their positions were measured (P-F16).
- **Head office** (`/app/org/:id`) and the Operator's Organisations with an organisation in it. No review account
  belongs to one, and making one would have meant changing shared operator data.
- **Join with a valid invite** (the preview before accepting). The review invites were accepted through the API.
- **Copy setup**, the receipt page (`/r/:id`), the plate editor (`PlateSheet`, from "Plate…" in a row menu), AI agent
  keys, Move and Delete past their first step, and people import past choosing a file.
- **The command menu.** It is mounted only in the desktop shell (`shell/DesktopShell.tsx:192`).
- **Text at 200% and very long names.** Only one long name was seeded ("Nisha Venkataraman-Subramaniam").
- **Side effects of the review**, all in the review's own kitchens. This instance is dedicated, so only the operator
  account may start a kitchen. The operator account started the five "Phone review …" kitchens and invited
  `m-admin@example.org` as their admin. One of them ("Phone review money kitchen", address `phone-review-money-uqr06`)
  is a stray from an interrupted re-run of the seed. The cook's run confirmed one claim (Nisha, ₹999) in
  `phone-review-money-uqfky`. Two holidays ("Phone review day", "Phone review two") were added there to trigger a toast.
