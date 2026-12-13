# Authorization: which model suits a kitchen

A study of RBAC, ReBAC, ABAC and fine-grained authorization (FGA, the Zanzibar family: OpenFGA,
SpiceDB), against what this application actually decides. It was asked for because a person can hold
only one role per row today, a role cannot change, and "several roles" is a workaround of several rows
that are grouped by name on screen. Nothing is built from it yet.

## What the application decides today

Read from the code, not assumed. Seventy-four row-level-security policies in the workspace migration
plus checks in the service, each a question of one of four kinds.

- **What a role may do**: Only the admin writes setup (services, items, menus, rates, rules). Only the cook decides a payment; only the admin reverses one. The cook records plates and sign-ups; the admin records anything.
- **Whose row it is**: A member reads and writes only their own entries (`person_id = app_person()`). Anyone may edit an entry they logged (`logged_by`). A cook sees members, not other staff. A key acts as the person it was made for.
- **What the kitchen has chosen**: _Who can change a plate_ (staff, request, direct). _The cook can add dishes_. A service counted _on request_. Cut-off hours. A kitchen without money.
- **What state and time allow**: A closed month is closed. A kitchen being moved is read-only. A person is active from and until a date. A service's first day.

Two more sit outside the kitchen and are not in question here: the **operator** of an instance
(`OPERATOR_EMAILS`) and the **organisation** head office, which sees its kitchens' size and standing and
no member.

## The models, each against those questions

**RBAC (roles).** Answers the first row exactly, and nothing else well. It fits because a kitchen has
three jobs that do not blur: run it, cook, eat. It stops fitting at the edges the application already has:
a role per _row_ rather than per _person_, no record of who granted what, no end date, and no way to
add or remove one without a second person.

**ReBAC (relationships).** Answers the second row: _this person owns this entry_, _this key acts for that
person_, _this organisation holds that kitchen_, _this account is that person_. The whole graph is four
relations deep and already lives in foreign keys (`person_id`, `logged_by`, `account_id`,
`organisation_kitchen`). A graph engine would add nothing but a second copy to keep in step.

**ABAC (attributes and conditions).** Answers the third and fourth rows. The kitchen's choices are
already a versioned, validated policy document (`policy_version`), and the time and state predicates are
SQL functions (`month_closed()`, `plate_rule()`, `workspace.read_only`). That is ABAC in all but name,
and it is the right shape: the rules are data the admin edits, and they apply from a date.

**FGA (Zanzibar-style tuples, a check API).** Built for _many objects shared among many subjects_, with
nesting and inheritance (a document in a folder, shared with a group). It buys a central, consistent
"can X do Y to Z" at the scale of millions of tuples. A kitchen has dozens to hundreds of people, one
database each, and no sharing of objects between people at all. It costs a second service that every
request waits on, a copy of the data that can drift from the database, and it moves the backstop out of
Postgres, which is where the trust model says every guarantee is finally enforced ("a rule that matters
is in both the first and the last"). It also breaks the self-hosting promise (one container and a
Postgres) and the Workers deployment. **Not suited.**

## What suits us: RBAC for who, ownership for whose, policy for when

A combination, and mostly what exists. The change is to make the first part honest.

1. **Roles as grants on one person.** A person is a single record (name, contact, sign-in). A role is a
   grant: person, role, who gave it, when, and when it ended. Three built-in roles; no custom-role editor
   (a kitchen has no need, and every custom role is a policy nobody has tested). Disabling a person ends
   every grant; ending one grant leaves the rest.
2. **Ownership stays as it is.** `person_id = app_person()` and `logged_by` are the relationships, in the
   policies, where the database enforces them. Keep them explicit and few.
3. **Policy and state stay as they are.** The kitchen's rules and the time and state predicates are
   unchanged. They answer "when", not "who".
4. **One place for the role-to-action matrix.** Today it is spread over 74 policies and the service. A
   small table or function (`may('decide_claim')`) read by both would let the matrix be shown to the
   admin ("what each role can do here", also useful in the guides) and tested as a table. This is the one
   idea borrowed from permission-based RBAC; it does not need custom roles to be worth it.

### Why "Member" is a role with data

Eating and billing hang off a person: enrolments, entries, claims, bills. If _consumer_ is a grant, ending
it must not delete that. It ends the person's eating period (`active_to`, which exists) and the history
stays; granting it again starts a new one. An admin who also eats is then one person with two grants,
not two rows to keep in step.

## Consequences, studied

- **Audit**: Every write is stamped with a person and the role acted in. A grant and a revocation are new events and must be logged with who made them; otherwise a role change is invisible.
- **Honest-by-design promise**: Today a person who is admin and cook is visible because it is two rows with a badge each. The same must be said from grants: who holds more than one role is shown, and what they did.
- **Row-level security**: `resolve_actor` returns grants, not rows. `app_role()` and `app_person()` keep their meaning (the role _acted as_), so the 74 policies need little change. Their tests are rewritten.
- **Safety rules**: The last admin cannot be removed. Only an admin grants. Nobody grants themselves a role they do not hold, except an admin, who can already do anything.
- **Invitations**: One invitation names a person and a set of roles. Accepting binds the account to the person once. This replaces one link with several secrets.
- **Export, import, move**: The bundle stores a person once with their grants. Format and import change; nothing is live, so the migration is edited in place.
- **Agent keys**: Unchanged: a key is one role of one person, with a scope narrower than the role.
- **People list**: One entry per person, with no grouping by name; the guess that two rows with one name are one person goes.
- **Tests and docs**: The database guard tests (`bun run drift:db`), the people specs, the promises, `trust-model.md` and the role guides change.

## Cost and order of work

Nothing is live, so there is no data migration. The work is the schema, `resolve_actor`, the people
service and its policies, the shared types, the bundle format, the people UI and the tests. Order that
keeps it checkable at each step: the grant table and `resolve_actor` first, with the existing policies
untouched and the guard tests green; then the service and the API; then the bundle; then the UI and the
invitation; then the docs and promises.

## Open questions for the owner

1. Is **Member** a role a person can lose while keeping the others (a cook who stops eating)? Recommended:
   yes, as above.
2. May a cook and an admin swap without a new invitation? Recommended: yes, a grant is not an invitation;
   an invitation only binds an account to a person.
3. Should the admin see a **role matrix** page (what each role can do in this kitchen)? Recommended: yes,
   generated from the one matrix.

## Build plan

Agreed direction: RBAC grants on one person, ownership and policy as they are, no FGA, one role matrix.
Each phase ends with the suite green and is a commit of its own.

One consequence to design first, because it is easy to miss. Today the admin who also cooks is two person
rows, so a stamp such as `logged_by` already says which hat was on. With one person and several grants,
`app_person()` is the same under every hat, and the stamp would stop telling them apart. So each stamped
record also carries the **role acted as** (`logged_as`, `decided_as`, `reversed_as`, and so on), set by the
same `BEFORE INSERT` triggers from `app_role()`, and the audit log shows it. Without this the
honest-by-design promise gets weaker.

1. **Schema and actors** (`apps/api/migrations/workspace/0001_init.sql`, edited in place). Remove `role` from
   `person`; add `person_role` (person, role, granted_by, granted_on, ended_on) with a rule that only a
   consumer grant may carry the eating period. `resolve_actor` returns the person's live grants.
   `bind_account` binds once per person. The unique index moves from (account, role) to (account). The
   stamp columns above. `context.ts` and `workspace.guards.test.ts` follow.
2. **Policies.** The 74 policies keep using `app_role()` and `app_person()`, which now mean the role acted as
   and the person. The ones that read `person.role` directly (for example `person_read`, "a cook sees
   members") join `person_role`. The role matrix (`role_may(role, action)`) is added and the policies that
   repeat a rule call it. `drift:db` guard list and its tests are updated; each guard must still be noticed.
3. **Service and API** (`service.ts`, `app.ts`, `schemas.ts`, `openapi.ts`, `hints.ts`, `meals.ts`). People are
   created and read with a role set. New calls to grant and end a role, with the last-admin rule and
   "only an admin grants". Every grant and end is audited. The role is no longer a field of the person.
4. **Invitations** (`platform/invites.ts`, control `invite` table, `Join`). An invitation names a person and
   binds the account once; the roles come from the person's grants. This removes the several-secrets link.
5. **Bundle, import and move** (`lifecycle/bundleio.ts`, `import.ts`, `receive.ts`, `external.ts`). A person
   is stored once with their grants; the format version and its test fixtures change.
6. **Core types and web** (`packages/core/src/types.ts`, `people/*`, `sections.ts`, the shell's "Acting
   as"). One entry per person, roles as a set in Add and Edit, the grouping by name removed, and a **Roles in
   this kitchen** page generated from the matrix.
7. **Tests, docs and promises.** The 32 API tests that make people by role move to a helper; the people and
   journey e2e specs; `trust-model.md`, the role guides, `DESIGN.md` section on roles, `PROMISES.md` where a
   promise names a role, and the `RUNBOOK` note on several roles.

Checks at the end: `bun run check`, the full API suite on Postgres, `drift:db` with every guard still caught,
the e2e suite on desktop and phone, and a manual pass through invite, accept, switch hat, remove a role and
disable a person.

The interim multi-row form (checkbox roles, one link carrying several secrets) was superseded by phases 4 and
6 and is not part of the build.

## Status

Built: phases 1 to 5, and the people part of 6. A person is one record with `person_role` grants; the policies
and `app.role` are unchanged; the last admin is protected by a trigger; invitations are to the person; the
bundle stores each person once with their grants; and People shows one entry with role checkboxes.

Changed from the plan: the role acted as is recorded once, in `audit_log.acted_as`, set by the audit trigger,
and not as a `*_as` column on each stamped table. One column on the trail is enough to tell the hats apart, and
it covers every audited table, including ones added later.

The role matrix is built. `ROLE_ACTIONS` in `packages/core/src/roles.ts` is the one statement of who may do
what; the admin reads it under People as **What each role can do**. Every rule about who may _write_ is held in
the `role_action` table and read through `role_may()` by the policies and guard triggers, and a test fails if
the list and the table differ. What a rule also depends on (whose row it is, the kitchen's own rule, the state
of the month) stays in the policy, where the row is. The rules about who may _read_ whose rows are not moved:
they are about ownership more than role, so the three read actions in the list are stated there only.

Moving the meal rules showed that the list had overstated the cook: a cook records plate changes and sign-ups
for others, and extras only where the kitchen's rule says so, but never a skip. The list now says that.
