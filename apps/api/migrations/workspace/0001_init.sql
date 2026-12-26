-- Workspace database, version 1.
--
-- One workspace per database. The role that runs this file owns every object. The
-- application role (named in meta.app_role by the provisioner before this runs)
-- owns nothing and bypasses nothing: row-level security applies to it, and it has
-- only the privileges granted at the end of this file.
--
-- The server states who is asking by setting, inside each transaction:
--   app.role       'admin' | 'supplier' | 'consumer'
--   app.person_id  the person's id
-- With neither set, the policies below match no rows.

CREATE TABLE meta (
  key   text PRIMARY KEY,
  value text NOT NULL
);

-- The provisioner records the application role's name here (not in a setting the
-- role could change itself) so that triggers can tell the application from the
-- owner, who imports and wipes.
INSERT INTO meta (key, value) VALUES ('app_role', current_setting('alimentation.app_role'));
-- The role that runs this file is the platform: it owns every object and is the only role that may hand
-- months over (see archive_cut_apply). Recorded here so that a trigger can ask who is really asking.
INSERT INTO meta (key, value) VALUES ('platform_role', current_user);

-- session_user, not current_user: inside a SECURITY DEFINER function current_user is
-- the function's owner, which would make the application look like the owner.
CREATE FUNCTION is_app_session() RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT session_user = (SELECT value FROM meta WHERE key = 'app_role') $$;

CREATE FUNCTION app_role() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.role', true), '') $$;

CREATE FUNCTION app_person() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.person_id', true), '')::uuid $$;

-- The AI agent acting for the person, when one is (set by the application beside the role and the person).
CREATE FUNCTION app_via() RETURNS jsonb
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.via', true), '')::jsonb $$;

-- Personal data is stored only as ciphertext produced by the application:
-- version byte 1, 12 byte nonce, ciphertext, 16 byte tag. Anything shorter or
-- differently versioned (such as plain text by mistake) is refused.
CREATE DOMAIN enc_blob AS bytea
  CHECK (octet_length(VALUE) >= 29 AND get_byte(VALUE, 0) = 1);

-- Money is whole paise.
CREATE DOMAIN paise AS bigint
  CHECK (VALUE >= 0 AND VALUE <= 10000000000);

CREATE TABLE workspace (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  time_zone  text NOT NULL DEFAULT 'Asia/Kolkata',
  -- Null means no cap (a dedicated workspace). The platform sets these on free ones.
  -- Set while the workspace is being moved. Enforced here, in the database, so no
  -- instance holding a stale idea of the workspace can write after the snapshot.
  read_only  boolean NOT NULL DEFAULT false,
  people_cap integer CHECK (people_cap IS NULL OR people_cap >= 0),
  row_cap    integer CHECK (row_cap IS NULL OR row_cap >= 0),
  -- Whether the kitchen puts a price on its meals. Chosen when the kitchen is made and fixed after: a guard
  -- below refuses any change. A kitchen without money counts meals and keeps no prices, claims, settlements
  -- or billed amounts, and the database refuses to hold them (see guard_money).
  money_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION workspace_time_zone_known() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.time_zone) THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: unknown time zone %', NEW.time_zone USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER workspace_time_zone_known BEFORE INSERT OR UPDATE ON workspace
  FOR EACH ROW EXECUTE FUNCTION workspace_time_zone_known();

-- The kitchen's region, one row. It is made with the workspace (with the defaults of a kitchen in India) and set to
-- what the person confirmed at first run. The time zone stays on the workspace row, where it already was, since the
-- database's idea of today reads it there. Money is whole units of the smallest denomination: `minor_digits` says how
-- many of them make one of the major ones (100 paise to a rupee, 1 yen to a yen). The currency cannot change once an
-- amount has been written in it (see keep_currency below); the other fields only change how things are shown.
CREATE TABLE kitchen_locale (
  id             boolean PRIMARY KEY DEFAULT true CHECK (id),
  currency_code  char(3) NOT NULL DEFAULT 'INR' CHECK (currency_code ~ '^[A-Z]{3}$'),
  currency_symbol text NOT NULL DEFAULT '₹' CHECK (length(currency_symbol) BETWEEN 1 AND 5),
  minor_digits   smallint NOT NULL DEFAULT 2 CHECK (minor_digits BETWEEN 0 AND 3),
  -- A BCP 47 tag. English is the only language written so far; the tag also says how numbers and months read.
  language       text NOT NULL DEFAULT 'en-IN' CHECK (length(language) BETWEEN 2 AND 35),
  -- 0 is Sunday, 6 is Saturday.
  week_start     smallint NOT NULL DEFAULT 1 CHECK (week_start BETWEEN 0 AND 6),
  date_format    text NOT NULL DEFAULT 'dmy' CHECK (date_format IN ('dmy', 'mdy', 'ymd')),
  -- The first month of the financial year, 1 to 12.
  fy_start_month smallint NOT NULL DEFAULT 4 CHECK (fy_start_month BETWEEN 1 AND 12)
);

CREATE FUNCTION workspace_makes_locale() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  -- A kitchen that keeps no money has no currency (ISO 4217's XXX, "no currency"), so no amount's symbol is ever
  -- written anywhere in it, the audit trail included.
  IF NEW.money_enabled THEN
    INSERT INTO kitchen_locale DEFAULT VALUES ON CONFLICT DO NOTHING;
  ELSE
    INSERT INTO kitchen_locale (currency_code, currency_symbol, minor_digits) VALUES ('XXX', '¤', 0)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER workspace_makes_locale AFTER INSERT ON workspace
  FOR EACH ROW EXECUTE FUNCTION workspace_makes_locale();

CREATE FUNCTION workspace_today() RETURNS date
  LANGUAGE sql STABLE
  AS $$ SELECT (now() AT TIME ZONE (SELECT time_zone FROM workspace))::date $$;

-- A diet the kitchen names. A dish or meal carries one and a person has one, so a plate that offers a swap in
-- their diet serves it without being asked. A kitchen starts with none and adds its own (the app suggests Veg, Non veg,
-- Jain and Egg), because only the kitchen knows what it cooks for. Retired like a service, never deleted.
CREATE TABLE diet_tag (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 30),
  position    smallint NOT NULL DEFAULT 0,
  archived_on date,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid
);
CREATE UNIQUE INDEX diet_tag_name ON diet_tag (lower(name));

CREATE TABLE person (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  -- The sign-in account (held by the platform) this person logs in as.
  account_id  uuid,
  name_enc    enc_blob NOT NULL,
  contact_enc enc_blob,
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  -- What a plate with options serves this person without being asked.
  diet_id     uuid REFERENCES diet_tag (id),
  active_from date,
  active_to   date,
  -- The kitchen's own code for the person (a room, staff or member number), which a file of people is matched on,
  -- so the same file brought again changes what is there and adds no one twice. Plain text on purpose: it must be
  -- unique, and ciphertext cannot be compared. It is a code the kitchen chose, and the CHECK keeps it to letters,
  -- digits and a few marks, so no name, email or phone number fits. The admin may change or clear it; a file only
  -- finds people by it or gives one to a person it adds.
  external_key text CONSTRAINT person_external_key_form CHECK (external_key ~ '^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,63}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (active_to IS NULL OR (active_from IS NOT NULL AND active_to >= active_from))
);

-- One sign-in is one person here, whatever roles they hold (the owner who also cooks is one person with two roles).
CREATE UNIQUE INDEX person_account ON person (account_id) WHERE account_id IS NOT NULL;
CREATE UNIQUE INDEX person_external_key ON person (external_key) WHERE external_key IS NOT NULL;

-- What a person may do in the kitchen: a grant for each role they hold. Admin runs the kitchen, supplier (the cook)
-- serves it and decides payments, consumer eats and is billed. A person holds any of them at once, and a grant
-- that ends is kept with who ended it and when: what the person did in it stays on the record, and the audit
-- trail says which hat was on for every change (audit_log.acted_as).
CREATE TABLE person_role (
  person_id  uuid NOT NULL REFERENCES person (id),
  role       text NOT NULL CHECK (role IN ('admin', 'supplier', 'consumer')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by uuid,
  ended_at   timestamptz,
  ended_by   uuid,
  PRIMARY KEY (person_id, role)
);

-- A kitchen always has someone who can run it: the last admin cannot be ended or switched off. (A move or an
-- import, which the platform runs, may leave a kitchen between two states and is not held to this.)
CREATE FUNCTION keep_an_admin() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  gone uuid;
BEGIN
  IF NOT is_app_session() THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'person_role' THEN
    IF NOT (NEW.role = 'admin' AND NEW.ended_at IS NOT NULL AND OLD.ended_at IS NULL) THEN RETURN NEW; END IF;
    gone := NEW.person_id;
  ELSE
    IF NOT (NEW.status = 'DISABLED' AND OLD.status = 'ACTIVE') THEN RETURN NEW; END IF;
    gone := NEW.id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM person_role r JOIN person p ON p.id = r.person_id
                  WHERE r.role = 'admin' AND r.ended_at IS NULL AND p.status = 'ACTIVE' AND p.id <> gone) THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: the kitchen needs an admin' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER person_role_keep_an_admin BEFORE UPDATE ON person_role
  FOR EACH ROW EXECUTE FUNCTION keep_an_admin();
CREATE TRIGGER person_keep_an_admin BEFORE UPDATE ON person
  FOR EACH ROW EXECUTE FUNCTION keep_an_admin();

-- What each role may do, as data: the start of a single statement of who may do what (`ROLE_ACTIONS` in
-- packages/core/src/roles.ts, shown to the admin as "Roles in this kitchen"). The policies of the few actions
-- listed here read it through role_may(); the rest are still written in the policies, and move here one at a
-- time. A row says how far a role reaches: all, own, or rule (only when the kitchen's own rule allows it, which the
-- policy then checks). No row is none. The application role cannot read or
-- change the table, only ask role_may(), so the rules cannot be rewritten from a request.
CREATE TABLE role_action (
  action text NOT NULL,
  role   text NOT NULL CHECK (role IN ('admin', 'supplier', 'consumer')),
  scope  text NOT NULL CHECK (scope IN ('all', 'own', 'rule')),
  PRIMARY KEY (action, role)
);
INSERT INTO role_action (action, role, scope) VALUES
  ('claim.decide', 'supplier', 'all'),
  ('claim.reverse', 'admin', 'all'),
  ('claim.reverse', 'supplier', 'own'),
  ('settlement.record', 'admin', 'all'),
  ('month.close', 'admin', 'all'),
  ('setup.write', 'admin', 'all'),
  ('people.manage', 'admin', 'all'),
  ('audit.read', 'admin', 'all'),
  ('plate.edit', 'admin', 'all'),
  ('plate.edit', 'supplier', 'rule'),
  ('special.write', 'admin', 'all'),
  ('special.write', 'supplier', 'all'),
  ('item.add.meal', 'admin', 'all'),
  ('item.add.meal', 'supplier', 'all'),
  ('item.add.dish', 'admin', 'all'),
  ('item.add.dish', 'supplier', 'rule'),
  ('item.add.extra', 'admin', 'all'),
  ('meals.skip', 'admin', 'all'),
  ('meals.skip', 'consumer', 'own'),
  ('meals.plate', 'admin', 'all'),
  ('meals.plate', 'supplier', 'all'),
  ('meals.plate', 'consumer', 'own'),
  ('meals.extra', 'admin', 'all'),
  ('meals.extra', 'supplier', 'rule'),
  ('meals.extra', 'consumer', 'own'),
  ('meals.kitchen-off', 'admin', 'all'),
  ('meals.kitchen-off', 'supplier', 'all'),
  ('meals.correct', 'admin', 'all'),
  ('meals.correct-plates', 'admin', 'all'),
  ('meals.correct-plates', 'supplier', 'all'),
  ('meals.days', 'admin', 'all'),
  ('meals.days', 'supplier', 'all'),
  ('meals.days', 'consumer', 'own'),
  ('standing.set', 'admin', 'all'),
  ('standing.set', 'supplier', 'all'),
  ('standing.set', 'consumer', 'rule'),
  ('standing.end', 'admin', 'all'),
  ('standing.end', 'supplier', 'all'),
  ('standing.end', 'consumer', 'own'),
  ('request.make', 'consumer', 'own'),
  ('request.decide', 'admin', 'all'),
  ('request.decide', 'supplier', 'all'),
  ('request.withdraw', 'admin', 'all'),
  ('request.withdraw', 'consumer', 'own'),
  ('request.void', 'admin', 'all'),
  ('claim.make', 'admin', 'all'),
  ('claim.make', 'consumer', 'own'),
  ('month.write-closed', 'admin', 'all');

-- How far the role this session acts as reaches in an action: 'all', 'own', 'rule' or 'none'.
CREATE FUNCTION role_may(p_action text) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT coalesce((SELECT scope FROM role_action WHERE action = p_action AND role = app_role()), 'none') $$;

-- The roles a person holds now. A definer, for the words that name who did something ("the cook").
CREATE FUNCTION roles_of(p_person uuid) RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT coalesce(array_agg(role ORDER BY role), '{}') FROM person_role WHERE person_id = p_person AND ended_at IS NULL $$;

-- Whether a person holds, or ever held, a role. A definer, because a member may read only their own rows.
CREATE FUNCTION has_role(p_person uuid, p_role text, p_live boolean DEFAULT true) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM person_role r
                        WHERE r.person_id = p_person AND r.role = p_role AND (NOT p_live OR r.ended_at IS NULL)) $$;

-- Rules and prices are appended and never edited, so past months cannot change. The one exception is the
-- version saved today, which may be replaced today (see policy_version_guard).
-- A version is saved on a day (effective_from): its operational rules (who may change a plate, the cook's
-- edits, special lead time, payments, month close, rate card back-dating) apply from that day. Its billing rules
-- (working days, holidays, monthly fee, leave charge, exception cut-off) change what a bill adds up to, so they
-- apply from billing_from, the first of a month; a version saved in the middle of a month cannot reach back into
-- a bill that month already has. Left out, billing_from is the first of the month on or after effective_from.
CREATE TABLE policy_version (
  effective_from date PRIMARY KEY,
  billing_from   date NOT NULL,
  doc            jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     uuid,
  CHECK (billing_from = date_trunc('month', billing_from)::date)
);

CREATE FUNCTION policy_version_defaults() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.billing_from IS NULL THEN
    NEW.billing_from := CASE WHEN NEW.effective_from = date_trunc('month', NEW.effective_from)::date
                             THEN NEW.effective_from
                             ELSE (date_trunc('month', NEW.effective_from) + interval '1 month')::date END;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER policy_version_defaults BEFORE INSERT ON policy_version
  FOR EACH ROW EXECUTE FUNCTION policy_version_defaults();

-- What a kitchen serves and when, as data with stable ids. Names, units and prices are the kitchen's own; only
-- three item kinds (a meal, a dish, an add-on) and five log actions are fixed. Nothing here carries a price, so every
-- kitchen has it whether or not it tracks money. Nothing is deleted: a service or an item is retired from a
-- date, once, and the rows that name it keep naming it.
CREATE TABLE service (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  position   smallint NOT NULL DEFAULT 0,
  archived_on date,
  -- 'everyone': whoever takes the service is counted every day it is served. 'request': nobody is counted until
  -- they are added for a day (a one-day row in person_service, made by the person, a cook or an admin).
  mode       text NOT NULL DEFAULT 'everyone' CHECK (mode IN ('everyone', 'request')),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
-- Retired ones count: a name is not reused for something else.
CREATE UNIQUE INDEX service_name ON service (lower(name));

CREATE TABLE catalogue_item (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  kind       text NOT NULL CHECK (kind IN ('meal', 'dish', 'addon')),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  unit       text NOT NULL CHECK (length(unit) BETWEEN 1 AND 20),
  max_qty    integer NOT NULL DEFAULT 20 CHECK (max_qty BETWEEN 1 AND 99),
  -- Whether it can be taken in parts (half a plate). A quantity is a whole number of 120ths of a unit, so a whole
  -- unit is 120, a half is 60, and a dish that does not take parts only ever holds multiples of 120.
  fractions  boolean NOT NULL DEFAULT false,
  -- The diet of an item. A meal or dish carries one when the kitchen has diets; an add-on may have none.
  diet_id    uuid REFERENCES diet_tag (id),
  archived_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  -- What a log entry and a menu cell point at, so that an item of the wrong kind cannot be named.
  UNIQUE (id, kind)
);
CREATE UNIQUE INDEX catalogue_item_name ON catalogue_item (lower(name));

-- Which services a consumer takes, and from when. Dated and inclusive at both ends.
CREATE TABLE person_service (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  person_id   uuid NOT NULL REFERENCES person (id),
  service_id  uuid NOT NULL REFERENCES service (id),
  active_from date NOT NULL,
  active_to   date,
  CHECK (active_to IS NULL OR active_to >= active_from)
);
CREATE INDEX person_service_person ON person_service (person_id, service_id);

-- What is served, dated and append-only like a rate card, and with no prices in it. The menu is one record
-- for the whole kitchen; what each service offers and which meal it serves on which weekday are its children.
CREATE TABLE menu (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  effective_from  date NOT NULL UNIQUE,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- What a service offers as extras: the add-ons one can ask for. (The table keeps its name; a meal is no longer
-- offered, it is served on a weekday, and a whole-meal alternative is a swap on its plate.)
CREATE TABLE menu_offer (
  menu_id    uuid NOT NULL REFERENCES menu (id),
  service_id uuid NOT NULL REFERENCES service (id),
  item_id    uuid NOT NULL,
  item_kind  text NOT NULL DEFAULT 'addon' CHECK (item_kind = 'addon'),
  PRIMARY KEY (menu_id, service_id, item_id),
  FOREIGN KEY (item_id, item_kind) REFERENCES catalogue_item (id, kind)
);

-- No row means that service is not served on that weekday.
CREATE TABLE menu_day (
  menu_id    uuid NOT NULL,
  service_id uuid NOT NULL,
  weekday    smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  meal_id    uuid NOT NULL,
  meal_kind  text NOT NULL DEFAULT 'meal' CHECK (meal_kind = 'meal'),
  PRIMARY KEY (menu_id, service_id, weekday),
  FOREIGN KEY (meal_id, meal_kind) REFERENCES catalogue_item (id, kind)
);

-- What a meal is made of and how it is priced, from a date: dated like a menu, and with no amount in it, so every
-- kitchen has it. A version is written in one transaction with its lines and swaps. One whose date is still ahead
-- may be replaced (deleted and written again) until its day comes; after that it is history.
CREATE TABLE plate_version (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  meal_id        uuid NOT NULL,
  meal_kind      text NOT NULL DEFAULT 'meal' CHECK (meal_kind = 'meal'),
  effective_from date NOT NULL,
  -- Inert in a kitchen without money.
  pricing        text NOT NULL DEFAULT 'plate' CHECK (pricing IN ('plate', 'sum')),
  less_credits   boolean NOT NULL DEFAULT true,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     uuid,
  FOREIGN KEY (meal_id, meal_kind) REFERENCES catalogue_item (id, kind),
  UNIQUE (meal_id, effective_from)
);
CREATE INDEX plate_version_meal ON plate_version (meal_id, effective_from);

CREATE TABLE plate_line (
  plate_id  uuid NOT NULL REFERENCES plate_version (id) ON DELETE CASCADE,
  position  integer NOT NULL CHECK (position >= 0),
  dish_id   uuid NOT NULL,
  dish_kind text NOT NULL DEFAULT 'dish' CHECK (dish_kind = 'dish'),
  qty       integer NOT NULL CHECK (qty BETWEEN 0 AND 11880),
  portion   boolean NOT NULL,
  FOREIGN KEY (dish_id, dish_kind) REFERENCES catalogue_item (id, kind),
  PRIMARY KEY (plate_id, dish_id)
);

CREATE TABLE plate_swap (
  plate_id  uuid NOT NULL,
  dish_id   uuid NOT NULL,
  position  integer NOT NULL CHECK (position >= 0),
  swap_to   uuid NOT NULL,
  swap_kind text NOT NULL DEFAULT 'dish' CHECK (swap_kind = 'dish'),
  FOREIGN KEY (plate_id, dish_id) REFERENCES plate_line (plate_id, dish_id) ON DELETE CASCADE,
  FOREIGN KEY (swap_to, swap_kind) REFERENCES catalogue_item (id, kind),
  CHECK (swap_to <> dish_id),
  PRIMARY KEY (plate_id, dish_id, swap_to)
);

-- Prices only. A kitchen that does not track money has none (see guard_money).
CREATE TABLE rate_card (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  effective_from  date NOT NULL UNIQUE,
  monthly_fee     paise NOT NULL DEFAULT 0,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);

-- A price per item, with an optional price for one service. No service means the price in every service.
CREATE TABLE rate_price (
  card_id    uuid NOT NULL REFERENCES rate_card (id),
  item_id    uuid NOT NULL REFERENCES catalogue_item (id),
  service_id uuid REFERENCES service (id),
  amount     paise NOT NULL,
  -- An optional fixed price for one portion of the item (half a plate at 30 instead of 25): a list of
  -- {"qty": 60, "amount": 3000}, qty in 120ths of a unit. It wins over the price times the portion.
  portions   jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(portions) = 'array'),
  UNIQUE NULLS NOT DISTINCT (card_id, item_id, service_id)
);

CREATE TABLE holiday (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  on_date    date NOT NULL,
  location   text,
  confirmed  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid
);
CREATE INDEX holiday_on_date ON holiday (on_date);

-- A meal served on one date in one service outside the menu. `replace` is for everyone who takes the service;
-- `optin` comes on top, and only those who join are served it (and pay). At most one replaces the meal of a
-- service and day; any number may be opted into, one per meal.
-- Something served on one day in one service, outside the menu: in place of the menu's meal, or as a sign-up on
-- top of it. It is made of a meal, dishes and add-ons, each optional, at least one served:
--   * a dish, in a quantity, `fixed` (everyone on it gets that much) or `changeable` (a person may have more or
--     less, down to none, with the same plate changes as a dish on a meal's plate, and no swap);
--   * an add-on, `fixed` (served to everyone on it and charged whether eaten or not; more may be asked for as an
--     extra) or `offered` (not served by default: on that day's list of extras, to ask for).
-- A part is priced at the rate card's price times its quantity, on top of the meal, unless the special has its own
-- amount, which then covers the quantities it names. The parts are a list on the special's own row, so they share
-- everything a special has: its history, the read-only and archived months, the handover and its checksum, the row
-- cap and who may write it. The list is checked when the special is made and does not change after: like the meal,
-- remove the special and make another. An item is never deleted, only archived, so a part names one that exists.
CREATE TABLE special (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  on_date    date NOT NULL,
  service_id uuid NOT NULL REFERENCES service (id),
  meal_id    uuid,
  -- [{"item_id": uuid, "qty": 120ths of the unit or null, "use": "fixed" | "changeable" | "offered"}]
  parts      jsonb NOT NULL DEFAULT '[]'::jsonb,
  meal_kind  text NOT NULL DEFAULT 'meal' CHECK (meal_kind = 'meal'),
  mode       text NOT NULL CHECK (mode IN ('replace', 'optin')),
  -- The price of the special, for the quantities it names; null means the meal's price and each part's. A kitchen
  -- without money has none.
  amount     bigint CHECK (amount IS NULL OR (amount >= 0 AND amount <= 10000000000)),
  -- Made inside the lead time: everyone on it may skip with no leave charge. Decided once by the server.
  late       boolean NOT NULL DEFAULT false,
  note_enc   enc_blob,
  created_by uuid NOT NULL REFERENCES person (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (meal_id, meal_kind) REFERENCES catalogue_item (id, kind),
  UNIQUE (id, mode),
  UNIQUE (on_date, service_id, meal_id)
);
CREATE UNIQUE INDEX special_one_replace ON special (on_date, service_id) WHERE mode = 'replace';

-- A person's ask to change a plate, for a kitchen whose rule is that the cook decides. Nothing here changes a
-- bill until it is accepted, and then what it made (a log entry or a regular change) carries its id. `ends_id` and
-- `result_id` are plain ids, so that no cycle ties asks to what they made.
CREATE TABLE plate_request (
  id              uuid PRIMARY KEY DEFAULT uuidv7(),
  person_id       uuid NOT NULL REFERENCES person (id),
  kind            text NOT NULL CHECK (kind IN ('day', 'standing', 'end')),
  -- day: the day. standing: the first day. end: the last day of the regular change.
  on_date         date NOT NULL,
  to_date         date CHECK (to_date IS NULL OR to_date >= on_date),
  service_id      uuid REFERENCES service (id),
  dish_id         uuid,
  dish_kind       text GENERATED ALWAYS AS (CASE WHEN dish_id IS NULL THEN NULL ELSE 'dish' END) STORED,
  swap_to         uuid,
  swap_kind       text GENERATED ALWAYS AS (CASE WHEN swap_to IS NULL THEN NULL ELSE 'dish' END) STORED,
  qty             integer CHECK (qty IS NULL OR qty BETWEEN 0 AND 11880),
  ends_id         uuid,
  note_enc        enc_blob,
  requested_by    uuid NOT NULL REFERENCES person (id),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn')),
  decided_by      uuid REFERENCES person (id),
  decided_at      timestamptz,
  decision_note_enc enc_blob,
  result_id       uuid,
  FOREIGN KEY (dish_id, dish_kind) REFERENCES catalogue_item (id, kind),
  FOREIGN KEY (swap_to, swap_kind) REFERENCES catalogue_item (id, kind),
  CHECK (CASE kind
    WHEN 'day' THEN service_id IS NOT NULL AND dish_id IS NOT NULL AND ends_id IS NULL AND to_date IS NULL
                    AND (swap_to IS NOT NULL OR qty IS NOT NULL)
    WHEN 'standing' THEN dish_id IS NOT NULL AND ends_id IS NULL AND (swap_to IS NOT NULL OR qty IS NOT NULL)
    WHEN 'end' THEN ends_id IS NOT NULL AND dish_id IS NULL AND swap_to IS NULL AND qty IS NULL AND to_date IS NULL
  END),
  CHECK (status NOT IN ('accepted', 'declined') OR (decided_by IS NOT NULL AND decided_at IS NOT NULL))
);
CREATE INDEX plate_request_person ON plate_request (person_id, on_date);
CREATE INDEX plate_request_pending ON plate_request (status) WHERE status = 'pending';

-- A regular change: a person's own swap or portion, for every day a plate holds the dish, until it ends. It is
-- configuration and not log: it ends by setting `to_date`, and is never edited otherwise. `swap_to` equal to the
-- dish means "as on the menu" from a date.
CREATE TABLE standing_change (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  person_id  uuid NOT NULL REFERENCES person (id),
  -- Null: every service the person takes.
  service_id uuid REFERENCES service (id),
  dish_id    uuid NOT NULL,
  dish_kind  text NOT NULL DEFAULT 'dish' CHECK (dish_kind = 'dish'),
  swap_to    uuid,
  swap_kind  text GENERATED ALWAYS AS (CASE WHEN swap_to IS NULL THEN NULL ELSE 'dish' END) STORED,
  qty        integer CHECK (qty IS NULL OR qty BETWEEN 0 AND 11880),
  from_date  date NOT NULL,
  to_date    date CHECK (to_date IS NULL OR to_date >= from_date),
  note_enc   enc_blob,
  set_by     uuid NOT NULL REFERENCES person (id),
  set_at     timestamptz NOT NULL DEFAULT now(),
  request_id uuid REFERENCES plate_request (id),
  FOREIGN KEY (dish_id, dish_kind) REFERENCES catalogue_item (id, kind),
  FOREIGN KEY (swap_to, swap_kind) REFERENCES catalogue_item (id, kind),
  CHECK (swap_to IS NOT NULL OR qty IS NOT NULL)
);
CREATE INDEX standing_change_person ON standing_change (person_id, dish_id);

CREATE TABLE log_entry (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  on_date       date NOT NULL,
  person_id     uuid REFERENCES person (id),
  all_consumers boolean NOT NULL DEFAULT false,
  action        text NOT NULL CHECK (action IN ('Leave', 'Plate', 'Extra', 'Join', 'Supplier Off')),
  -- Null means the whole day. Leave and Supplier Off may be either; Plate, Extra and Join name the one service.
  service_id    uuid REFERENCES service (id),
  -- Plate: the dish on the plate that is changed (the slot). Extra: the add-on. Otherwise null.
  item_id       uuid,
  item_kind     text,
  -- Plate: the dish served instead of the slot's. Null keeps the slot's dish.
  swap_to       uuid,
  swap_kind     text GENERATED ALWAYS AS (CASE WHEN swap_to IS NULL THEN NULL ELSE 'dish' END) STORED,
  -- Plate: the portion (0 to the dish's largest), or null to keep it. Extra: how many.
  qty           integer CHECK (qty IS NULL OR qty BETWEEN 0 AND 11880),
  -- Join: the opt-in special joined.
  special_id    uuid,
  special_mode  text CHECK (special_mode IS NULL OR special_mode = 'optin'),
  -- Set when the entry was made by accepting an ask.
  request_id    uuid REFERENCES plate_request (id),
  note_enc      enc_blob,
  logged_by     uuid NOT NULL REFERENCES person (id),
  logged_at     timestamptz NOT NULL DEFAULT now(),
  -- When the entry was last changed after it was logged (a skip may be changed until its month closes). A skip
  -- is judged by when the person last decided it. Set by the database on an update; null while never changed.
  changed_at    timestamptz,
  FOREIGN KEY (item_id, item_kind) REFERENCES catalogue_item (id, kind),
  FOREIGN KEY (swap_to, swap_kind) REFERENCES catalogue_item (id, kind),
  FOREIGN KEY (special_id, special_mode) REFERENCES special (id, mode),
  CHECK ((item_id IS NULL) = (item_kind IS NULL)),
  CHECK ((special_id IS NULL) = (special_mode IS NULL)),
  -- Supplier Off is for everyone and for no one in particular; all else is for one person.
  CHECK ((action = 'Supplier Off') = all_consumers),
  CHECK ((person_id IS NULL) = all_consumers),
  -- coalesce, because a CHECK that comes out null passes.
  CHECK (CASE action
    WHEN 'Leave' THEN item_id IS NULL AND qty IS NULL AND swap_to IS NULL AND special_id IS NULL
    WHEN 'Supplier Off' THEN item_id IS NULL AND qty IS NULL AND swap_to IS NULL AND special_id IS NULL
    WHEN 'Plate' THEN service_id IS NOT NULL AND coalesce(item_kind = 'dish', false)
                      AND (swap_to IS NOT NULL OR qty IS NOT NULL) AND special_id IS NULL
    WHEN 'Extra' THEN service_id IS NOT NULL AND coalesce(item_kind = 'addon', false)
                      AND qty IS NOT NULL AND qty >= 1 AND swap_to IS NULL AND special_id IS NULL
    WHEN 'Join' THEN service_id IS NOT NULL AND item_id IS NULL AND special_id IS NOT NULL
                     AND qty IS NULL AND swap_to IS NULL
  END)
);
CREATE INDEX log_entry_person_date ON log_entry (person_id, on_date);
CREATE INDEX log_entry_date ON log_entry (on_date);
-- A whole day (no service) and one service are different to an index; the stamp trigger refuses the pair.
CREATE UNIQUE INDEX log_one_leave ON log_entry (on_date, person_id, service_id) NULLS NOT DISTINCT
  WHERE action = 'Leave';
CREATE UNIQUE INDEX log_one_off ON log_entry (on_date, service_id) NULLS NOT DISTINCT
  WHERE action = 'Supplier Off';
-- One change to a slot of a person's plate on a day, and one sign-up per person and special.
CREATE UNIQUE INDEX log_one_plate ON log_entry (on_date, person_id, service_id, item_id) WHERE action = 'Plate';
CREATE UNIQUE INDEX log_one_join ON log_entry (person_id, special_id) WHERE action = 'Join';
CREATE UNIQUE INDEX log_one_extra ON log_entry (on_date, person_id, service_id, item_id) WHERE action = 'Extra';
CREATE INDEX log_entry_special ON log_entry (special_id) WHERE special_id IS NOT NULL;

CREATE TABLE claim (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  consumer_id uuid NOT NULL REFERENCES person (id),
  paid_at     timestamptz NOT NULL,
  for_month   date NOT NULL CHECK (extract(day FROM for_month) = 1),
  amount      paise NOT NULL CHECK (amount > 0),
  method      text NOT NULL CHECK (method IN ('UPI', 'Cash', 'Bank transfer', 'Other')),
  ref_note_enc enc_blob,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX claim_consumer_month ON claim (consumer_id, for_month);

-- One decision per claim, and the first is final: the primary key is the claim.
CREATE TABLE claim_decision (
  claim_id   uuid PRIMARY KEY REFERENCES claim (id),
  decision   text NOT NULL CHECK (decision IN ('Confirmed', 'Disputed')),
  note_enc   enc_blob,
  decided_by uuid NOT NULL REFERENCES person (id),
  decided_at timestamptz NOT NULL DEFAULT now(),
  CHECK (decision <> 'Disputed' OR note_enc IS NOT NULL)
);

-- The admin (any decision) or the cook (their own, the same day) can undo a decision, and says why. The decision row itself stays.
CREATE TABLE claim_reversal (
  claim_id    uuid PRIMARY KEY REFERENCES claim_decision (claim_id),
  reason_enc  enc_blob NOT NULL,
  reversed_by uuid NOT NULL REFERENCES person (id),
  reversed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settlement (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  on_date     date NOT NULL,
  consumer_id uuid NOT NULL REFERENCES person (id),
  for_month   date NOT NULL CHECK (extract(day FROM for_month) = 1),
  type        text NOT NULL CHECK (type IN ('Payment', 'Query', 'Query Resolved')),
  amount      paise,
  note_enc    enc_blob,
  recorded_by uuid NOT NULL REFERENCES person (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((type = 'Payment') = (amount IS NOT NULL AND amount > 0))
);
CREATE INDEX settlement_consumer_month ON settlement (consumer_id, for_month);

CREATE TABLE month_close (
  for_month   date NOT NULL CHECK (extract(day FROM for_month) = 1),
  consumer_id uuid NOT NULL REFERENCES person (id),
  meals       integer NOT NULL CHECK (meals >= 0),
  -- Null when the close only locks the month, which is all a kitchen without money can do (see guard_close).
  billed      paise,
  closed_on   date NOT NULL,
  -- Null when the workspace's automatic rule closed it.
  closed_by   uuid REFERENCES person (id),
  PRIMARY KEY (for_month, consumer_id)
);

CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  table_name text NOT NULL,
  row_id     text NOT NULL,
  action     text NOT NULL,
  actor      uuid,
  -- The role the actor had on for this change: a person who is admin and cook is both, and the trail says which.
  acted_as   text,
  at         timestamptz NOT NULL DEFAULT now(),
  -- The AI agent that made the change for the actor, when one did (`app.via`): a person can give an agent a key of
  -- its own (the platform keeps it; see the control database's agent_key), and the people a change affects read in
  -- History that an agent made it, and which one. The database writes it, so no code path can forget.
  via        jsonb,
  -- Rows as they were and are. Personal columns are ciphertext, so this is too.
  before     jsonb,
  after      jsonb
);

-- The role an entry was logged in, from the trail's own record of the change. A definer, because a member may
-- not read the trail but may be told "the cook logged this", which is no secret; null when the record is gone.
CREATE FUNCTION entry_logged_as(p_entry uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT acted_as FROM audit_log
         WHERE table_name = 'log_entry' AND row_id = p_entry::text AND action = 'INSERT'
         ORDER BY id LIMIT 1 $$;

-- ---------------------------------------------------------------------------
-- Rules that hold whoever is writing.

-- The rules whose operational part is in force on a day: the version saved most recently on or before it.
-- Read the operational rules from it, with workspace_today() as the day, and nothing else.
CREATE FUNCTION policy_on(d date) RETURNS jsonb
  LANGUAGE sql STABLE
  AS $$
    SELECT coalesce(
      (SELECT doc FROM policy_version WHERE effective_from <= d ORDER BY effective_from DESC LIMIT 1),
      '{"workingDays":[1,2,3,4,5],"monthClose":{"mode":"manual","afterClose":"flag"}}'::jsonb)
  $$;

-- The rules that bill the month a day is in: the version whose billing rules start on or before its first day
-- (the later saved, if several start together). Read the billing rules from it, and nothing else.
CREATE FUNCTION policy_billing_on(d date) RETURNS jsonb
  LANGUAGE sql STABLE
  AS $$
    SELECT coalesce(
      (SELECT doc FROM policy_version WHERE billing_from <= date_trunc('month', d)::date
        ORDER BY billing_from DESC, effective_from DESC LIMIT 1),
      '{"workingDays":[1,2,3,4,5],"monthClose":{"mode":"manual","afterClose":"flag"}}'::jsonb)
  $$;

CREATE FUNCTION is_working_day(d date) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$
    SELECT (policy_billing_on(d) -> 'workingDays') @> to_jsonb(extract(dow FROM d)::int)
  $$;

-- Whether a stored close exists, and the workspace does not run without closing.
CREATE FUNCTION month_closed(d date, pid uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT (policy_on(workspace_today()) -> 'monthClose' ->> 'mode') IS DISTINCT FROM 'off'
       AND EXISTS (
         SELECT 1 FROM month_close
          WHERE for_month = date_trunc('month', d)::date
            AND (pid IS NULL OR consumer_id = pid))
  $$;

-- The admin may still edit a closed month unless the workspace blocks changes after close.
CREATE FUNCTION close_blocks_admin(d date) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT (policy_on(workspace_today()) -> 'monthClose' ->> 'afterClose') = 'block' $$;

-- Which month a row belongs to, as the first day of that month, for the tables whose months can be handed over
-- and removed. A decision or a reversal belongs to the month of its claim, and an audit row to the month of
-- the row it describes. Null for anything else, which is never removed.
CREATE FUNCTION archive_row_month(tbl text, r jsonb) RETURNS date
  LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN CASE tbl
    WHEN 'claim' THEN (r ->> 'for_month')::date
    WHEN 'settlement' THEN (r ->> 'for_month')::date
    WHEN 'month_close' THEN (r ->> 'for_month')::date
    WHEN 'log_entry' THEN date_trunc('month', (r ->> 'on_date')::date)::date
    WHEN 'special' THEN date_trunc('month', (r ->> 'on_date')::date)::date
    WHEN 'plate_request' THEN date_trunc('month', (r ->> 'on_date')::date)::date
    -- A regular change leaves with a cut only once it has ended: the month it ended in. One that is still open
    -- has none, and is never removed.
    WHEN 'standing_change' THEN date_trunc('month', (r ->> 'to_date')::date)::date
    WHEN 'claim_decision' THEN (SELECT c.for_month FROM claim c WHERE c.id = (r ->> 'claim_id')::uuid)
    WHEN 'claim_reversal' THEN (SELECT c.for_month FROM claim c WHERE c.id = (r ->> 'claim_id')::uuid)
    WHEN 'audit_log' THEN
      CASE WHEN r ->> 'table_name' = 'audit_log' THEN NULL
           ELSE archive_row_month(r ->> 'table_name', coalesce(r -> 'after', r -> 'before')) END
    ELSE NULL
  END;
END $$;

-- The one narrow door through which a row of an append-only table may be deleted: whole months, handed over,
-- by archive_cut_apply and by nothing else. All of these must hold, and a setting alone is never enough:
--   * the statement is a delete of a row of one of the fixed tables, in a month at or before the cut;
--   * the transaction-local setting alimentation.archiving names the cut;
--   * the caller is the platform role (inside a definer function current_user is its owner, so a session of
--     the application role cannot satisfy this, and is_app_session() is false);
--   * archive_cut_apply is on the call stack, so the platform role deleting by hand is refused too.
-- There is no branch for an update, anywhere.
CREATE FUNCTION archive_delete_allowed(tbl text, r jsonb) RETURNS boolean
  LANGUAGE plpgsql STABLE AS $$
DECLARE
  cut text := nullif(current_setting('alimentation.archiving', true), '');
  m date;
  ctx text;
BEGIN
  IF cut IS NULL OR tbl IS NULL
     OR tbl <> ALL (ARRAY['audit_log', 'claim_reversal', 'claim_decision', 'claim', 'settlement', 'month_close', 'log_entry',
                          'special', 'plate_request', 'standing_change']) THEN
    RETURN false;
  END IF;
  IF is_app_session() OR current_user IS DISTINCT FROM (SELECT value FROM meta WHERE key = 'platform_role') THEN
    RETURN false;
  END IF;
  m := archive_row_month(tbl, r);
  IF m IS NULL OR m > cut::date THEN
    RETURN false;
  END IF;
  GET DIAGNOSTICS ctx = PG_CONTEXT;
  RETURN position('archive_cut_apply(' IN ctx) > 0;
END $$;

CREATE FUNCTION forbid_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT is_app_session() AND archive_delete_allowed(TG_TABLE_NAME, to_jsonb(OLD)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

-- Prices are never edited. A set whose day is still ahead may be taken back (deleted with its prices, and perhaps
-- written again): until its day comes nothing was billed by it. Once in force it is history.
CREATE FUNCTION guard_rate_card_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  starts date;
BEGIN
  IF TG_OP = 'DELETE' AND is_app_session() THEN
    IF TG_TABLE_NAME = 'rate_card' THEN
      starts := OLD.effective_from;
    ELSE
      SELECT effective_from INTO starts FROM rate_card WHERE id = OLD.card_id;
    END IF;
    IF starts > workspace_today() THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: prices that have come into force are history and cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' AND NOT is_app_session() AND archive_delete_allowed(TG_TABLE_NAME, to_jsonb(OLD)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER rate_card_append_only BEFORE UPDATE OR DELETE ON rate_card
  FOR EACH ROW EXECUTE FUNCTION guard_rate_card_change();
-- A menu is never changed in place. It is replaced (deleted and written again, in one transaction) while its month
-- is still open: no consumer's month_close for it exists. Once a month is closed its menu is history.
CREATE FUNCTION guard_menu_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  d date;
BEGIN
  IF TG_OP = 'DELETE' AND is_app_session() THEN
    IF TG_TABLE_NAME = 'menu' THEN
      d := OLD.effective_from;
    ELSE
      d := (SELECT effective_from FROM menu WHERE id = (to_jsonb(OLD) ->> 'menu_id')::uuid);
    END IF;
    IF d IS NULL OR NOT month_closed(d, NULL) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: a menu of a closed month is history and cannot be replaced' USING ERRCODE = 'P0001';
  END IF;
  RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER menu_append_only BEFORE UPDATE OR DELETE ON menu
  FOR EACH ROW EXECUTE FUNCTION guard_menu_change();
CREATE TRIGGER menu_offer_append_only BEFORE UPDATE OR DELETE ON menu_offer
  FOR EACH ROW EXECUTE FUNCTION guard_menu_change();
CREATE TRIGGER menu_day_append_only BEFORE UPDATE OR DELETE ON menu_day
  FOR EACH ROW EXECUTE FUNCTION guard_menu_change();
CREATE TRIGGER rate_price_append_only BEFORE UPDATE OR DELETE ON rate_price
  FOR EACH ROW EXECUTE FUNCTION guard_rate_card_change();
-- Rules are append-only, with one controlled exception: the version saved today may be replaced today (its rules
-- and the month its billing rules start), so a small kitchen can correct what it just saved. Its day, its author
-- and every earlier version stay as they are, and the audit trail keeps what it said before.
CREATE FUNCTION policy_version_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.effective_from = workspace_today()
     AND NEW.effective_from = OLD.effective_from
     AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
     AND NEW.created_at = OLD.created_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;

CREATE TRIGGER policy_version_append_only BEFORE UPDATE OR DELETE ON policy_version
  FOR EACH ROW EXECUTE FUNCTION policy_version_guard();
CREATE TRIGGER claim_decision_append_only BEFORE UPDATE OR DELETE ON claim_decision
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER claim_reversal_append_only BEFORE UPDATE OR DELETE ON claim_reversal
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER settlement_append_only BEFORE UPDATE OR DELETE ON settlement
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Who did it, and when, is the server's word and never the caller's. The owner
-- (importing a moved workspace) keeps what the file says.
-- The names of the people who are cooks now, so a member who pays the cook can be told whose confirmation a payment
-- waits for. Nothing else about them or anyone: no contact, code, diet or dates. A definer, because a member may read
-- only their own row of person. The names leave as ciphertext with the id it is bound to, opened by the application
-- like every name. A cook who is switched off, or no longer holds the role, is not named.
CREATE FUNCTION cook_names() RETURNS TABLE (id uuid, name_enc enc_blob)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT p.id, p.name_enc FROM person p
      JOIN person_role r ON r.person_id = p.id AND r.role = 'supplier' AND r.ended_at IS NULL
     WHERE p.status = 'ACTIVE'
     ORDER BY p.created_at
  $$;

CREATE FUNCTION person_billing(p_person uuid) RETURNS TABLE (is_member boolean, active_from date, active_to date)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  -- Whether the person holds or held the consumer role: their past billing stays true.
  AS $$ SELECT has_role(p.id, 'consumer', false), p.active_from, p.active_to
          FROM person p WHERE p.id = p_person $$;

-- Whether a person takes a service on a date. Definer, because a consumer may read only their own rows.
CREATE FUNCTION enrolled_on(p_person uuid, p_service uuid, d date) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM person_service
       WHERE person_id = p_person AND service_id = p_service
         AND active_from <= d AND (active_to IS NULL OR d <= active_to))
  $$;

-- Whether a person has a closed month between two dates (both included; a null end is open) that the caller
-- may not change: the same lock a log entry is under.
CREATE FUNCTION enrolment_locked(p_person uuid, lo date, hi date) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM month_close c
       WHERE c.consumer_id = p_person
         AND c.for_month >= date_trunc('month', lo)::date
         AND (hi IS NULL OR c.for_month <= hi)
         AND (policy_on(workspace_today()) -> 'monthClose' ->> 'mode') IS DISTINCT FROM 'off'
         AND (role_may('month.write-closed') <> 'all' OR close_blocks_admin(c.for_month)))
  $$;

-- Who may change a plate in the kitchen on a day: 'staff' (only the cook or admin records it), 'request' (the
-- person asks and the cook accepts) or 'direct' (the person sets it). It is an operational rule, so the one saved
-- most recently decides, whatever day the change is for (d is kept so callers need not change).
CREATE FUNCTION plate_rule(d date) RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT coalesce(policy_on(workspace_today()) -> 'plateChanges' ->> 'who', 'direct') $$;

-- Whether the kitchen lets the cook add dishes and swap options to a plate (prices stay with the admin).
CREATE FUNCTION cook_edits_plates() RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT coalesce((policy_on(workspace_today()) -> 'cookEdits' ->> 'plates')::boolean, false) $$;

-- The meal a service serves on a date: the special's, when one replaces the menu (null when it serves dishes
-- only), else the menu's cell. Null when none.
CREATE FUNCTION meal_served(p_service uuid, d date) RETURNS uuid
  LANGUAGE sql STABLE
  AS $$
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM special s WHERE s.on_date = d AND s.service_id = p_service AND s.mode = 'replace')
        THEN (SELECT s.meal_id FROM special s WHERE s.on_date = d AND s.service_id = p_service AND s.mode = 'replace')
      ELSE (SELECT md.meal_id FROM menu_day md
             WHERE md.service_id = p_service AND md.weekday = extract(dow FROM d)::int
               AND md.menu_id = (SELECT m.id FROM menu m WHERE m.effective_from <= d ORDER BY m.effective_from DESC LIMIT 1))
    END
  $$;

-- The parts of the specials of a service on a day (only the replace special's, when asked), one row each.
CREATE FUNCTION special_parts(p_service uuid, d date, p_replace_only boolean)
  RETURNS TABLE (item_id uuid, qty integer, use text)
  LANGUAGE sql STABLE
  AS $$
    SELECT (x ->> 'item_id')::uuid, (x ->> 'qty')::integer, x ->> 'use'
      FROM special s, jsonb_array_elements(s.parts) x
     WHERE s.on_date = d AND s.service_id = p_service AND (NOT p_replace_only OR s.mode = 'replace')
  $$;

-- The version of a meal's plate in force on a date. Null when the meal has none.
CREATE FUNCTION plate_in_force(p_meal uuid, d date) RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT id FROM plate_version WHERE meal_id = p_meal AND effective_from <= d ORDER BY effective_from DESC LIMIT 1 $$;

CREATE FUNCTION stamp_log_entry() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  who record;
  it record;
  line record;
  target record;
  plate uuid;
  max_allowed integer;
  parts_ok boolean;
  slot_kind text;
BEGIN
  IF TG_OP = 'INSERT' AND is_app_session() THEN
    NEW.logged_by := app_person();
    NEW.logged_at := now();
    NEW.changed_at := NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.logged_by <> OLD.logged_by OR NEW.logged_at <> OLD.logged_at) THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: who logged an entry, and when, cannot change' USING ERRCODE = 'P0001';
  END IF;
  -- A change after the entry was first logged is dated by the database, and a skip is judged by it.
  IF TG_OP = 'UPDATE' AND is_app_session() THEN
    IF NEW.changed_at IS DISTINCT FROM OLD.changed_at THEN
      RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: when an entry was changed is the database''s to say' USING ERRCODE = 'P0001';
    END IF;
    -- (A generated column is not computed yet in a trigger that runs before the row is written.)
    IF (to_jsonb(NEW) - 'changed_at' - 'swap_kind') IS DISTINCT FROM (to_jsonb(OLD) - 'changed_at' - 'swap_kind') THEN
      NEW.changed_at := now();
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' THEN
    IF NOT is_working_day(NEW.on_date) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is not a working day', NEW.on_date USING ERRCODE = 'P0001';
    END IF;
    IF NEW.person_id IS NOT NULL THEN
      SELECT * INTO who FROM person_billing(NEW.person_id);
      IF NOT who.is_member THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: only consumers are billed' USING ERRCODE = 'P0001';
      END IF;
      IF who.active_from IS NULL OR NEW.on_date < who.active_from
         OR (who.active_to IS NOT NULL AND NEW.on_date > who.active_to) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that person is not billed on %', NEW.on_date USING ERRCODE = 'P0001';
      END IF;
      IF NEW.service_id IS NOT NULL AND NOT enrolled_on(NEW.person_id, NEW.service_id, NEW.on_date) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that person does not take that service on %', NEW.on_date USING ERRCODE = 'P0001';
      END IF;
    END IF;
    IF NEW.item_id IS NOT NULL THEN
      SELECT * INTO it FROM catalogue_item WHERE id = NEW.item_id;
      -- An item that does not exist is the foreign key's to refuse, and an entry with no service where one
      -- is needed is the shape check's.
      IF FOUND THEN
        slot_kind := it.kind;
        IF it.archived_on IS NOT NULL AND it.archived_on <= NEW.on_date THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: % is no longer served on %', it.name, NEW.on_date USING ERRCODE = 'P0001';
        END IF;
        -- An item named as the wrong kind is the foreign key's to refuse, and says so in its own words.
        IF NEW.action = 'Extra' AND NEW.item_kind IS NOT DISTINCT FROM it.kind THEN
          IF NEW.qty > it.max_qty * 120 THEN
            RAISE EXCEPTION 'ALIMENTATION_RULE: at most % of % at a time', it.max_qty, it.name USING ERRCODE = 'P0001';
          END IF;
          IF NEW.qty % 120 <> 0 AND NOT it.fractions THEN
            RAISE EXCEPTION 'ALIMENTATION_RULE: % is not counted in parts', it.name USING ERRCODE = 'P0001';
          END IF;
          IF NEW.service_id IS NOT NULL AND NOT EXISTS (
               SELECT 1 FROM menu_offer o
                WHERE o.menu_id = (SELECT m.id FROM menu m WHERE m.effective_from <= NEW.on_date
                                    ORDER BY m.effective_from DESC LIMIT 1)
                  AND o.service_id = NEW.service_id AND o.item_id = NEW.item_id)
             -- An add-on a special of the day serves or offers may be asked for too.
             AND NOT EXISTS (SELECT 1 FROM special_parts(NEW.service_id, NEW.on_date, false) sp
                              WHERE sp.item_id = NEW.item_id AND sp.use IN ('fixed', 'offered')) THEN
            RAISE EXCEPTION 'ALIMENTATION_RULE: % is not offered by that service on %', it.name, NEW.on_date USING ERRCODE = 'P0001';
          END IF;
        END IF;
      END IF;
    END IF;

    -- A change to a plate names a dish that is on the plate served to that service that day (the replace
    -- special's meal, else the menu's), and a swap and a portion that plate allows.
    IF NEW.action = 'Plate' AND NEW.service_id IS NOT NULL AND NEW.item_id IS NOT NULL
       AND NEW.item_kind = 'dish' AND slot_kind = 'dish' THEN
      plate := plate_in_force(meal_served(NEW.service_id, NEW.on_date), NEW.on_date);
      SELECT * INTO line FROM plate_line WHERE plate_id = plate AND dish_id = NEW.item_id;
      IF NOT FOUND THEN
        -- A dish the day's special serves, and lets a person have more or less of, is changed like one on the
        -- plate. It offers no swap: the swap check below finds none on the plate for it.
        SELECT true AS portion INTO line FROM special_parts(NEW.service_id, NEW.on_date, true) sp
         WHERE sp.item_id = NEW.item_id AND sp.use = 'changeable';
        IF NOT FOUND THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: that dish is not on the plate on %', NEW.on_date USING ERRCODE = 'P0001';
        END IF;
      END IF;
      SELECT max_qty * 120, fractions INTO max_allowed, parts_ok FROM catalogue_item WHERE id = NEW.item_id;
      IF NEW.swap_to IS NOT NULL AND NEW.swap_to <> NEW.item_id THEN
        IF NOT EXISTS (SELECT 1 FROM plate_swap WHERE plate_id = plate AND dish_id = NEW.item_id AND swap_to = NEW.swap_to) THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: the plate does not offer that swap' USING ERRCODE = 'P0001';
        END IF;
        SELECT * INTO target FROM catalogue_item WHERE id = NEW.swap_to;
        IF target.archived_on IS NOT NULL AND target.archived_on <= NEW.on_date THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: % is no longer served on %', target.name, NEW.on_date USING ERRCODE = 'P0001';
        END IF;
        max_allowed := target.max_qty * 120;
        parts_ok := target.fractions;
      END IF;
      IF NEW.qty IS NOT NULL THEN
        IF NOT line.portion THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: the portion of that dish is fixed' USING ERRCODE = 'P0001';
        END IF;
        IF NEW.qty > max_allowed THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: at most % of that dish at a time', max_allowed / 120 USING ERRCODE = 'P0001';
        END IF;
        IF NEW.qty % 120 <> 0 AND NOT parts_ok THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: that dish is not counted in parts' USING ERRCODE = 'P0001';
        END IF;
      END IF;
      -- Who may change a plate is the kitchen's rule for the day. An ask that was accepted is recorded by the
      -- cook or the admin, so it is never the person's own change.
      IF TG_OP = 'INSERT' AND is_app_session() AND role_may('meals.plate') = 'own' AND plate_rule(NEW.on_date) <> 'direct' THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: in this kitchen the cook records changes to a plate' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    -- A sign-up names an opt-in special of that day and service.
    IF NEW.action = 'Join' AND NEW.special_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM special x WHERE x.id = NEW.special_id AND x.on_date = NEW.on_date
                                   AND x.service_id = NEW.service_id AND x.mode = 'optin') THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: there is no such special to join on %', NEW.on_date USING ERRCODE = 'P0001';
    END IF;

    -- A whole day and one of its services cannot both be left, or both be off. The unique indexes see
    -- the same scope twice; this sees a whole day against a part. Serialised, so that two writers
    -- who cannot see each other's row do not both pass.
    IF NEW.action IN ('Leave', 'Supplier Off') THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.action || NEW.on_date::text || coalesce(NEW.person_id::text, '*'), 0));
      IF EXISTS (
           SELECT 1 FROM log_entry x
            WHERE x.on_date = NEW.on_date AND x.action = NEW.action
              AND x.person_id IS NOT DISTINCT FROM NEW.person_id
              AND x.id <> NEW.id
              AND x.service_id IS DISTINCT FROM NEW.service_id
              AND (x.service_id IS NULL OR NEW.service_id IS NULL)) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: the whole day and one of its services cannot both be %', lower(NEW.action) USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  -- A closed month is closed to everyone but the admin, and to the admin too where
  -- the workspace says so.
  IF is_app_session() THEN
    IF month_closed(CASE WHEN TG_OP = 'DELETE' THEN OLD.on_date ELSE NEW.on_date END,
                    CASE WHEN TG_OP = 'DELETE' THEN OLD.person_id ELSE NEW.person_id END)
       AND (role_may('month.write-closed') <> 'all'
            OR close_blocks_admin(CASE WHEN TG_OP = 'DELETE' THEN OLD.on_date ELSE NEW.on_date END)) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER log_entry_stamp BEFORE INSERT OR UPDATE OR DELETE ON log_entry
  FOR EACH ROW EXECUTE FUNCTION stamp_log_entry();

-- A service or an item is retired from a date, once. The date cannot move to another, so a bill that was right
-- when it was made stays right; it can be taken away altogether, which brings the service or item back from then
-- on (what was served while it was retired is whatever the menus of those days said, and they are not changed).
CREATE FUNCTION keep_archived_once() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.archived_on IS NOT NULL AND NEW.archived_on IS NOT NULL
     AND NEW.archived_on IS DISTINCT FROM OLD.archived_on THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % was retired on % and that cannot change', OLD.name, OLD.archived_on USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER service_keep_archived_once BEFORE UPDATE ON service
  FOR EACH ROW EXECUTE FUNCTION keep_archived_once();
-- How a service counts people is fixed when it is made: retire it and add another to change it.
CREATE FUNCTION keep_service_mode() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.mode IS DISTINCT FROM OLD.mode THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: how % counts people cannot change; retire it and add another', OLD.name USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER service_keep_mode BEFORE UPDATE ON service
  FOR EACH ROW EXECUTE FUNCTION keep_service_mode();
CREATE TRIGGER catalogue_item_keep_archived_once BEFORE UPDATE ON catalogue_item
  FOR EACH ROW EXECUTE FUNCTION keep_archived_once();
CREATE TRIGGER diet_tag_keep_archived_once BEFORE UPDATE ON diet_tag
  FOR EACH ROW EXECUTE FUNCTION keep_archived_once();

-- Behaviour hangs on the kind, the unit is what a count is of, and the largest quantity is what an entry was
-- checked against: none of them changes under an item that has been used. A rename is allowed (and audited).
CREATE FUNCTION keep_item_shape() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind OR NEW.unit IS DISTINCT FROM OLD.unit
     OR NEW.max_qty IS DISTINCT FROM OLD.max_qty THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: the kind, unit and largest quantity of an item cannot change; add a new item' USING ERRCODE = 'P0001';
  END IF;
  -- Parts can be switched on at any time, and off only while nothing has been recorded in parts.
  IF OLD.fractions AND NOT NEW.fractions AND (
       EXISTS (SELECT 1 FROM plate_line WHERE dish_id = NEW.id AND qty % 120 <> 0)
    OR EXISTS (SELECT 1 FROM standing_change WHERE (dish_id = NEW.id OR swap_to = NEW.id) AND qty % 120 <> 0)
    OR EXISTS (SELECT 1 FROM plate_request WHERE (dish_id = NEW.id OR swap_to = NEW.id) AND qty % 120 <> 0)
    OR EXISTS (SELECT 1 FROM log_entry WHERE (item_id = NEW.id OR swap_to = NEW.id) AND qty % 120 <> 0)
    OR EXISTS (SELECT 1 FROM special s, jsonb_array_elements(s.parts) x
                WHERE (x ->> 'item_id')::uuid = NEW.id AND (x ->> 'qty')::integer % 120 <> 0)) THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: some of this has been recorded in parts, so it cannot go back to whole units' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER catalogue_item_keep_shape BEFORE UPDATE ON catalogue_item
  FOR EACH ROW EXECUTE FUNCTION keep_item_shape();

-- The services a person takes: a consumer, once at a time per service, and a closed month stays as it was.
CREATE FUNCTION stamp_person_service() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  who record;
  far constant date := '9999-12-31';
  lo date;
  hi date;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.person_id <> OLD.person_id OR NEW.service_id <> OLD.service_id) THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: who takes which service cannot change; end it and add another' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT * INTO who FROM person_billing(NEW.person_id);
    IF NOT who.is_member THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: only consumers take a service' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('person_service' || NEW.person_id::text, 0));
    -- A service that is on request is added one day at a time.
    IF EXISTS (SELECT 1 FROM service sv WHERE sv.id = NEW.service_id AND sv.mode = 'request')
       AND NEW.active_to IS DISTINCT FROM NEW.active_from THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: a service on request is added for one day at a time' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
         SELECT 1 FROM person_service x
          WHERE x.person_id = NEW.person_id AND x.service_id = NEW.service_id AND x.id <> NEW.id
            AND x.active_from <= coalesce(NEW.active_to, far) AND NEW.active_from <= coalesce(x.active_to, far)) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: that person already takes that service on some of those days' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- The days whose bill this changes, and whether any of them is in a month the caller may not touch.
  IF is_app_session() THEN
    IF TG_OP = 'INSERT' THEN
      IF enrolment_locked(NEW.person_id, NEW.active_from, NEW.active_to) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
      END IF;
    ELSIF TG_OP = 'DELETE' THEN
      IF enrolment_locked(OLD.person_id, OLD.active_from, OLD.active_to) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
      END IF;
    ELSE
      IF NEW.active_from <> OLD.active_from THEN
        lo := least(NEW.active_from, OLD.active_from);
        hi := greatest(NEW.active_from, OLD.active_from) - 1;
        IF enrolment_locked(NEW.person_id, lo, hi) THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
        END IF;
      END IF;
      IF NEW.active_to IS DISTINCT FROM OLD.active_to THEN
        lo := least(coalesce(NEW.active_to, far), coalesce(OLD.active_to, far)) + 1;
        hi := greatest(coalesce(NEW.active_to, far), coalesce(OLD.active_to, far));
        IF enrolment_locked(NEW.person_id, lo, CASE WHEN hi = far THEN NULL ELSE hi END) THEN
          RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER person_service_stamp BEFORE INSERT OR UPDATE OR DELETE ON person_service
  FOR EACH ROW EXECUTE FUNCTION stamp_person_service();

-- A menu or a rate card is written in one transaction with its children, and never added to later. The
-- application role cannot add an offer, a day or a price to a menu or card that already exists, so a
-- published record cannot be extended behind the append-only rule. (The owner, who imports a moved kitchen,
-- keeps the dates the file says.)
CREATE FUNCTION guard_same_transaction() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  made timestamptz;
BEGIN
  IF is_app_session() THEN
    IF TG_TABLE_NAME = 'rate_price' THEN
      SELECT created_at INTO made FROM rate_card WHERE id = NEW.card_id;
      -- A price for an item made in this same transaction is no change to history (nothing was ever priced
      -- for it), so it may join a card that already starts that day.
      IF made IS DISTINCT FROM now()
         AND (SELECT created_at FROM catalogue_item WHERE id = NEW.item_id) = now() THEN
        RETURN NEW;
      END IF;
    ELSE
      SELECT created_at INTO made FROM menu WHERE id = NEW.menu_id;
    END IF;
    IF made IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % can only be added in the transaction that made its parent', TG_TABLE_NAME USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER menu_offer_same_transaction BEFORE INSERT ON menu_offer
  FOR EACH ROW EXECUTE FUNCTION guard_same_transaction();
CREATE TRIGGER menu_day_same_transaction BEFORE INSERT ON menu_day
  FOR EACH ROW EXECUTE FUNCTION guard_same_transaction();
CREATE TRIGGER rate_price_same_transaction BEFORE INSERT ON rate_price
  FOR EACH ROW EXECUTE FUNCTION guard_same_transaction();

-- Plates: dated like a menu, written in one transaction with their lines and swaps, and never edited. One whose
-- date is still ahead may be replaced (deleted and written again): until its day comes nothing was billed by it.
CREATE FUNCTION guard_plate_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  made date;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF NOT is_app_session() THEN
    RETURN OLD;
  END IF;
  IF TG_TABLE_NAME = 'plate_version' THEN
    made := OLD.effective_from;
  ELSE
    -- A line or a swap goes with its version, which has already gone when this is a cascade.
    SELECT effective_from INTO made FROM plate_version WHERE id = OLD.plate_id;
    IF NOT FOUND THEN
      RETURN OLD;
    END IF;
  END IF;
  IF made <= workspace_today() THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: a plate that has come into force is history and cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER plate_version_append_only BEFORE UPDATE OR DELETE ON plate_version
  FOR EACH ROW EXECUTE FUNCTION guard_plate_change();
CREATE TRIGGER plate_line_append_only BEFORE UPDATE OR DELETE ON plate_line
  FOR EACH ROW EXECUTE FUNCTION guard_plate_change();
CREATE TRIGGER plate_swap_append_only BEFORE UPDATE OR DELETE ON plate_swap
  FOR EACH ROW EXECUTE FUNCTION guard_plate_change();

-- Lines and swaps are added only in the transaction that made their version, so a plate cannot be extended behind
-- the append-only rule. (The owner, who imports a moved kitchen, keeps what the file says.)
CREATE FUNCTION guard_plate_same_transaction() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  made timestamptz;
BEGIN
  IF is_app_session() THEN
    SELECT created_at INTO made FROM plate_version WHERE id = NEW.plate_id;
    IF made IS DISTINCT FROM now() THEN
      RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % can only be added in the transaction that made its plate', TG_TABLE_NAME USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER plate_line_same_transaction BEFORE INSERT ON plate_line
  FOR EACH ROW EXECUTE FUNCTION guard_plate_same_transaction();
CREATE TRIGGER plate_swap_same_transaction BEFORE INSERT ON plate_swap
  FOR EACH ROW EXECUTE FUNCTION guard_plate_same_transaction();

-- A plate begins after the last closed month, lists dishes that are not retired on its first day, each at most
-- its largest portion, and who made it is the server's word.
CREATE FUNCTION stamp_plate_version() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF is_app_session() THEN
    NEW.created_by := app_person();
    NEW.created_at := now();
    IF EXISTS (SELECT 1 FROM month_close c WHERE c.for_month >= date_trunc('month', NEW.effective_from)::date) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: a new plate cannot start in a month that has already closed' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER plate_version_stamp BEFORE INSERT ON plate_version
  FOR EACH ROW EXECUTE FUNCTION stamp_plate_version();

CREATE FUNCTION stamp_plate_line() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  d date := (SELECT effective_from FROM plate_version WHERE id = NEW.plate_id);
  it record;
BEGIN
  IF TG_TABLE_NAME = 'plate_line' THEN
    SELECT * INTO it FROM catalogue_item WHERE id = NEW.dish_id;
    IF NEW.qty > it.max_qty * 120 THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: at most % of % on a plate', it.max_qty, it.name USING ERRCODE = 'P0001';
    END IF;
    IF NEW.qty % 120 <> 0 AND NOT it.fractions THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is not counted in parts', it.name USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT * INTO it FROM catalogue_item WHERE id = NEW.swap_to;
  END IF;
  IF is_app_session() AND it.archived_on IS NOT NULL AND it.archived_on <= d THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: % is no longer served on %', it.name, d USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER plate_line_stamp BEFORE INSERT ON plate_line
  FOR EACH ROW EXECUTE FUNCTION stamp_plate_line();
CREATE TRIGGER plate_swap_stamp BEFORE INSERT ON plate_swap
  FOR EACH ROW EXECUTE FUNCTION stamp_plate_line();

-- A plate may not leave a logged change of a day it governs without something to stand on: every Plate entry
-- on or after its first day (and before the next version) must still name a dish on the plate, a swap it offers
-- and a portion it allows. Checked at commit, when the version and its lines are all there. The twin of the
-- engine's PLATE_ORPHANS_LOG.
CREATE FUNCTION plate_orphans(p_plate uuid) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    WITH v AS (SELECT id, meal_id, effective_from FROM plate_version WHERE id = p_plate),
    span AS (
      SELECT v.id, v.meal_id, v.effective_from AS lo,
             (SELECT min(n.effective_from) FROM plate_version n
               WHERE n.meal_id = v.meal_id AND n.effective_from > v.effective_from) AS hi
        FROM v)
    SELECT count(*)::int
      FROM log_entry e, span
     WHERE e.action = 'Plate' AND e.on_date >= span.lo AND (span.hi IS NULL OR e.on_date < span.hi)
       AND meal_served(e.service_id, e.on_date) = span.meal_id
       AND NOT EXISTS (
         SELECT 1 FROM plate_line l
          WHERE l.plate_id = span.id AND l.dish_id = e.item_id
            AND (e.swap_to IS NULL OR e.swap_to = e.item_id
                 OR EXISTS (SELECT 1 FROM plate_swap w WHERE w.plate_id = l.plate_id AND w.dish_id = l.dish_id AND w.swap_to = e.swap_to))
            AND (e.qty IS NULL OR l.portion))
  $$;

CREATE FUNCTION check_plate_orphans() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF is_app_session() AND EXISTS (SELECT 1 FROM plate_version WHERE id = NEW.id) AND plate_orphans(NEW.id) > 0 THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: a change somebody logged for a day that plate governs would no longer fit it' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER plate_version_orphans AFTER INSERT ON plate_version
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_plate_orphans();

-- A special: made by the cook or the admin for a day the kitchen serves that service, and while the month is
-- open. Once made it keeps its day, service and meal; its mode, price and note may change (not to replace while
-- people have joined: the foreign key from their entries sees to that). Made late is the server's word.
CREATE FUNCTION stamp_special() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  d date := CASE WHEN TG_OP = 'DELETE' THEN OLD.on_date ELSE NEW.on_date END;
  it record;
BEGIN
  IF TG_OP = 'INSERT' AND is_app_session() THEN
    NEW.created_by := app_person();
    NEW.created_at := now();
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.on_date, NEW.service_id, NEW.meal_id, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM (OLD.on_date, OLD.service_id, OLD.meal_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: a special keeps its day, service and meal; remove it and make another' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT is_working_day(d) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is not a working day', d USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM menu_day md
          WHERE md.service_id = NEW.service_id AND md.weekday = extract(dow FROM d)::int
            AND md.menu_id = (SELECT m.id FROM menu m WHERE m.effective_from <= d ORDER BY m.effective_from DESC LIMIT 1)) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: that service is not served on %', d USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM holiday h
                WHERE h.on_date = d
                  AND (h.confirmed OR coalesce(policy_billing_on(d) -> 'holidays' ->> 'count', 'confirmed') = 'all')) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is a holiday', d USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO it FROM catalogue_item WHERE id = NEW.meal_id;
    IF it.archived_on IS NOT NULL AND it.archived_on <= d THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is no longer served on %', it.name, d USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF is_app_session() AND month_closed(d, NULL) AND (role_may('month.write-closed') <> 'all' OR close_blocks_admin(d)) THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER special_stamp BEFORE INSERT OR UPDATE OR DELETE ON special
  FOR EACH ROW EXECUTE FUNCTION stamp_special();

-- A kitchen without money prices no special, whoever is writing (the owner who imports one included).
CREATE FUNCTION guard_special_money() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.amount IS NOT NULL AND NOT money_enabled() THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: this kitchen does not track money' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER special_guard_money BEFORE INSERT OR UPDATE ON special
  FOR EACH ROW EXECUTE FUNCTION guard_special_money();

-- What a special is made of is checked once, when it is made, and kept.
CREATE FUNCTION check_special_parts() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  x jsonb;
  it record;
  part_id uuid;
  part_qty integer;
  part_use text;
  least integer;
  seen uuid[] := '{}';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.parts IS DISTINCT FROM OLD.parts THEN
      RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: a special keeps what it serves; remove it and make another' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF jsonb_typeof(NEW.parts) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: what a special serves is a list' USING ERRCODE = 'P0001';
  END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(NEW.parts) LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR (x - 'item_id' - 'qty' - 'use') <> '{}'::jsonb
       OR jsonb_typeof(x -> 'item_id') IS DISTINCT FROM 'string'
       OR (x -> 'qty' IS NOT NULL AND jsonb_typeof(x -> 'qty') NOT IN ('number', 'null')) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: a part of a special names an item, a quantity and how it is served' USING ERRCODE = 'P0001';
    END IF;
    part_id := (x ->> 'item_id')::uuid;
    part_use := x ->> 'use';
    part_qty := (x ->> 'qty')::integer;
    SELECT * INTO it FROM catalogue_item c WHERE c.id = part_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: a part of a special names an item the kitchen does not have' USING ERRCODE = 'P0001';
    END IF;
    IF it.kind NOT IN ('dish', 'addon') THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: a special serves one meal; % is a meal', it.name USING ERRCODE = 'P0001';
    END IF;
    IF part_use IS NULL OR part_use NOT IN ('fixed', 'changeable', 'offered')
       OR (part_use = 'changeable' AND it.kind <> 'dish') OR (part_use = 'offered' AND it.kind <> 'addon') THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: a dish is fixed or changeable, an add-on fixed or offered (%)', it.name USING ERRCODE = 'P0001';
    END IF;
    IF part_use = 'offered' THEN
      IF part_qty IS NOT NULL THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: % is offered, so a person says how many', it.name USING ERRCODE = 'P0001';
      END IF;
    END IF;
    -- A fixed part is served, so at least some of it; a changeable dish may come down to none.
    least := CASE part_use WHEN 'fixed' THEN 1 ELSE 0 END;
    IF part_use = 'offered' THEN
      NULL;
    ELSIF part_qty IS NULL OR part_qty < least OR part_qty > it.max_qty * 120 THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is served in a quantity of at most %, and % of it', it.name,
        it.max_qty, (CASE least WHEN 1 THEN 'some' ELSE 'none or some' END) USING ERRCODE = 'P0001';
    ELSIF part_qty % 120 <> 0 AND NOT it.fractions THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is not counted in parts', it.name USING ERRCODE = 'P0001';
    END IF;
    IF it.archived_on IS NOT NULL AND it.archived_on <= NEW.on_date THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is no longer served on %', it.name, NEW.on_date USING ERRCODE = 'P0001';
    END IF;
    IF part_id = ANY (seen) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is named twice', it.name USING ERRCODE = 'P0001';
    END IF;
    IF NEW.meal_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM plate_line l WHERE l.plate_id = plate_in_force(NEW.meal_id, NEW.on_date) AND l.dish_id = part_id) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: % is already on the meal''s plate', it.name USING ERRCODE = 'P0001';
    END IF;
    seen := seen || part_id;
  END LOOP;
  IF NEW.meal_id IS NULL AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(NEW.parts) e WHERE e.value ->> 'use' <> 'offered') THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: a special serves a meal, a dish or an add-on' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER special_parts_check BEFORE INSERT OR UPDATE ON special
  FOR EACH ROW EXECUTE FUNCTION check_special_parts();

-- A regular change: for a consumer, once at a time per dish (a change for every service overlaps one for a single
-- service), and a closed month stays as it was. It is ended by setting its last day, never extended, and one that
-- has not begun may be removed. Modelled on stamp_person_service.
CREATE FUNCTION stamp_standing_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  who record;
  far constant date := '9999-12-31';
  lo date;
  hi date;
BEGIN
  IF TG_OP = 'INSERT' AND is_app_session() THEN
    NEW.set_by := app_person();
    NEW.set_at := now();
  END IF;
  -- The hand-over of old months lets go of the ask a kept change came from (it does so as the platform, inside
  -- archive_cut_apply, with the cut named in a setting); nothing else may change anything but the last day.
  IF TG_OP = 'UPDATE' AND (is_app_session() OR nullif(current_setting('alimentation.archiving', true), '') IS NULL) THEN
    IF (to_jsonb(NEW) - 'to_date' - 'swap_kind') IS DISTINCT FROM (to_jsonb(OLD) - 'to_date' - 'swap_kind') THEN
      RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: a regular change is only ever ended; stop it and make another' USING ERRCODE = 'P0001';
    END IF;
    IF NEW.to_date IS NULL OR (OLD.to_date IS NOT NULL AND NEW.to_date >= OLD.to_date) THEN
      RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: a regular change can end sooner but never run longer' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NOT is_app_session() AND nullif(current_setting('alimentation.archiving', true), '') IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF is_app_session() AND OLD.from_date <= workspace_today() THEN
      RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: a regular change that has begun is ended, not removed' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT * INTO who FROM person_billing(NEW.person_id);
    IF NOT who.is_member THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: only consumers have a regular change' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'INSERT' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('standing' || NEW.person_id::text || NEW.dish_id::text, 0));
      IF EXISTS (
           SELECT 1 FROM standing_change x
            WHERE x.person_id = NEW.person_id AND x.dish_id = NEW.dish_id AND x.id <> NEW.id
              AND (x.service_id IS NULL OR NEW.service_id IS NULL OR x.service_id = NEW.service_id)
              AND x.from_date <= coalesce(NEW.to_date, far) AND NEW.from_date <= coalesce(x.to_date, far)) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that person already has a regular change for that dish on some of those days' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;

  IF is_app_session() THEN
    IF TG_OP = 'INSERT' THEN
      IF enrolment_locked(NEW.person_id, NEW.from_date, NEW.to_date) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
      END IF;
    ELSIF TG_OP = 'DELETE' THEN
      IF enrolment_locked(OLD.person_id, OLD.from_date, OLD.to_date) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
      END IF;
    ELSE
      lo := NEW.to_date + 1;
      hi := OLD.to_date;
      IF enrolment_locked(NEW.person_id, lo, hi) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER standing_change_stamp BEFORE INSERT OR UPDATE OR DELETE ON standing_change
  FOR EACH ROW EXECUTE FUNCTION stamp_standing_change();

-- An ask: made by the person for themselves, only where the kitchen's rule is that the cook decides. It then moves
-- one way: the person may withdraw it while it is pending, the cook or the admin may accept or decline it (not
-- into a closed month), and the admin may void a decision, which makes it pending again. Nothing else changes.
CREATE FUNCTION stamp_plate_request() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  staff boolean := role_may('request.decide') = 'all';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF is_app_session() THEN
      NEW.requested_by := app_person();
      NEW.requested_at := now();
      NEW.status := 'pending';
      NEW.decided_by := NULL;
      NEW.decided_at := NULL;
      NEW.decision_note_enc := NULL;
      NEW.result_id := NULL;
      IF NEW.person_id <> app_person() THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: a person asks for themselves' USING ERRCODE = 'P0001';
      END IF;
      IF plate_rule(NEW.on_date) <> 'request' THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: in this kitchen a plate is not changed by asking' USING ERRCODE = 'P0001';
      END IF;
      IF month_closed(NEW.on_date, NEW.person_id) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF is_app_session() THEN
      RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: an ask is withdrawn, not removed' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  -- UPDATE: the ask itself never changes, only what became of it.
  IF (to_jsonb(NEW) - 'status' - 'decided_by' - 'decided_at' - 'decision_note_enc' - 'result_id' - 'dish_kind' - 'swap_kind')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'decided_by' - 'decided_at' - 'decision_note_enc' - 'result_id' - 'dish_kind' - 'swap_kind') THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: an ask cannot be edited; withdraw it and ask again' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND is_app_session() THEN
    IF OLD.status = 'pending' AND NEW.status = 'withdrawn' THEN
      IF OLD.person_id <> app_person() AND role_may('request.withdraw') <> 'all' THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: only the person who asked can withdraw it' USING ERRCODE = 'P0001';
      END IF;
    ELSIF OLD.status = 'pending' AND NEW.status IN ('accepted', 'declined') THEN
      IF NOT staff THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: only the cook or the admin decides an ask' USING ERRCODE = 'P0001';
      END IF;
      NEW.decided_by := app_person();
      NEW.decided_at := now();
      IF NEW.status = 'accepted' AND month_closed(OLD.on_date, OLD.person_id)
         AND (role_may('month.write-closed') <> 'all' OR close_blocks_admin(OLD.on_date)) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
      END IF;
    ELSIF OLD.status IN ('accepted', 'declined') AND NEW.status = 'pending' THEN
      IF role_may('request.void') <> 'all' THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: only the admin can void a decision' USING ERRCODE = 'P0001';
      END IF;
      IF month_closed(OLD.on_date, OLD.person_id) AND close_blocks_admin(OLD.on_date) THEN
        RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
      END IF;
      NEW.decided_by := NULL;
      NEW.decided_at := NULL;
      NEW.decision_note_enc := NULL;
      NEW.result_id := NULL;
    ELSE
      RAISE EXCEPTION 'ALIMENTATION_RULE: that ask cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'P0001';
    END IF;
  ELSIF is_app_session() AND (NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decision_note_enc IS DISTINCT FROM OLD.decision_note_enc
          OR NEW.result_id IS DISTINCT FROM OLD.result_id) THEN
    -- The note and the result are written in the same statement as the decision, or by whoever decided.
    IF NOT staff OR OLD.status = 'pending' THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: an ask is changed by deciding it' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER plate_request_stamp BEFORE INSERT OR UPDATE OR DELETE ON plate_request
  FOR EACH ROW EXECUTE FUNCTION stamp_plate_request();

CREATE FUNCTION stamp_decision() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF is_app_session() THEN
    NEW.decided_by := app_person();
    NEW.decided_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER claim_decision_stamp BEFORE INSERT ON claim_decision
  FOR EACH ROW EXECUTE FUNCTION stamp_decision();

CREATE FUNCTION stamp_reversal() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF is_app_session() THEN
    NEW.reversed_by := app_person();
    NEW.reversed_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER claim_reversal_stamp BEFORE INSERT ON claim_reversal
  FOR EACH ROW EXECUTE FUNCTION stamp_reversal();

CREATE FUNCTION stamp_settlement() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF is_app_session() THEN
    NEW.recorded_by := app_person();
    NEW.created_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER settlement_stamp BEFORE INSERT ON settlement
  FOR EACH ROW EXECUTE FUNCTION stamp_settlement();

CREATE FUNCTION stamp_claim() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF is_app_session() THEN
    NEW.created_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER claim_stamp BEFORE INSERT ON claim
  FOR EACH ROW EXECUTE FUNCTION stamp_claim();

-- A holiday in a closed month changes bills, so the same lock applies.
CREATE FUNCTION guard_holiday() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  d date := CASE WHEN TG_OP = 'DELETE' THEN OLD.on_date ELSE NEW.on_date END;
BEGIN
  IF is_app_session() AND month_closed(d, NULL) AND close_blocks_admin(d) THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: that month is closed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER holiday_guard BEFORE INSERT OR UPDATE OR DELETE ON holiday
  FOR EACH ROW EXECUTE FUNCTION guard_holiday();

-- ---------------------------------------------------------------------------
-- Read-only. While a workspace is being moved, the application role can read and
-- nothing else. Statement-level, so it fires even when no row would change.

CREATE FUNCTION guard_read_only() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF is_app_session() AND (SELECT read_only FROM workspace) THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: this workspace is read-only while it is moved' USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER workspace_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON workspace
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER kitchen_locale_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON kitchen_locale
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER person_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON person
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER person_role_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON person_role
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER policy_version_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON policy_version
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER rate_card_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON rate_card
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER menu_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON menu
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER diet_tag_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON diet_tag
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER service_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON service
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER catalogue_item_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON catalogue_item
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER person_service_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON person_service
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER menu_offer_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON menu_offer
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER menu_day_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON menu_day
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER rate_price_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON rate_price
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER holiday_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON holiday
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER log_entry_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON log_entry
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER plate_version_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON plate_version
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER plate_line_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON plate_line
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER plate_swap_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON plate_swap
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER special_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON special
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER standing_change_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON standing_change
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER plate_request_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON plate_request
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER claim_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON claim
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER claim_decision_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON claim_decision
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER claim_reversal_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON claim_reversal
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER settlement_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON settlement
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER month_close_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON month_close
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();

-- ---------------------------------------------------------------------------
-- Caps. Null means none. A free workspace has them; a dedicated one does not.

CREATE FUNCTION enforce_people_cap() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  cap integer;
BEGIN
  SELECT people_cap INTO cap FROM workspace;
  -- People are counted as the meter counts them: a person who is both admin and cook is two rows and one
  -- sign-in, so a second row for a sign-in already here takes no room.
  IF cap IS NOT NULL
     AND NOT (NEW.account_id IS NOT NULL AND EXISTS (SELECT 1 FROM person WHERE account_id = NEW.account_id))
     AND (SELECT count(*) FROM person) >= cap THEN
    RAISE EXCEPTION 'ALIMENTATION_QUOTA: this workspace is at its limit of % people', cap USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER person_cap BEFORE INSERT ON person
  FOR EACH ROW EXECUTE FUNCTION enforce_people_cap();

CREATE FUNCTION enforce_row_cap() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  cap integer;
BEGIN
  SELECT row_cap INTO cap FROM workspace;
  IF cap IS NOT NULL AND
     (SELECT (SELECT count(*) FROM log_entry) + (SELECT count(*) FROM claim)
           + (SELECT count(*) FROM settlement) + (SELECT count(*) FROM claim_decision)
           + (SELECT count(*) FROM special) + (SELECT count(*) FROM standing_change)
           + (SELECT count(*) FROM plate_request)) >= cap THEN
    RAISE EXCEPTION 'ALIMENTATION_QUOTA: this workspace is at its limit of % records', cap USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER log_entry_cap BEFORE INSERT ON log_entry FOR EACH ROW EXECUTE FUNCTION enforce_row_cap();
CREATE TRIGGER claim_cap BEFORE INSERT ON claim FOR EACH ROW EXECUTE FUNCTION enforce_row_cap();
CREATE TRIGGER settlement_cap BEFORE INSERT ON settlement FOR EACH ROW EXECUTE FUNCTION enforce_row_cap();
CREATE TRIGGER claim_decision_cap BEFORE INSERT ON claim_decision FOR EACH ROW EXECUTE FUNCTION enforce_row_cap();
CREATE TRIGGER special_cap BEFORE INSERT ON special FOR EACH ROW EXECUTE FUNCTION enforce_row_cap();
CREATE TRIGGER standing_change_cap BEFORE INSERT ON standing_change FOR EACH ROW EXECUTE FUNCTION enforce_row_cap();
CREATE TRIGGER plate_request_cap BEFORE INSERT ON plate_request FOR EACH ROW EXECUTE FUNCTION enforce_row_cap();

-- ---------------------------------------------------------------------------
-- Audit trail: every change to the records people care about, written by the
-- database so no code path can forget. SECURITY DEFINER because the application
-- role may not write the table directly.

CREATE FUNCTION audit_row() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  src jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
  rid text;
BEGIN
  -- Removing a month that was handed over leaves no audit row of its own: the cut says it happened.
  IF TG_OP = 'DELETE' AND NOT is_app_session() AND archive_delete_allowed(TG_TABLE_NAME, to_jsonb(OLD)) THEN
    RETURN NULL;
  END IF;
  -- Letting go of the ask a regular change came from, when its month is handed over, is the cut's doing and the
  -- cut says it happened.
  IF TG_OP = 'UPDATE' AND NOT is_app_session() AND nullif(current_setting('alimentation.archiving', true), '') IS NOT NULL THEN
    RETURN NULL;
  END IF;
  SELECT string_agg(src ->> k, '|' ORDER BY ord) INTO rid
    FROM unnest(string_to_array(TG_ARGV[0], ',')) WITH ORDINALITY AS t(k, ord);
  INSERT INTO audit_log (table_name, row_id, action, actor, acted_as, via, before, after)
  VALUES (TG_TABLE_NAME, rid, TG_OP, app_person(), app_role(), app_via(),
          CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
          CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END);
  RETURN NULL;
END $$;

-- One line in the audit trail for a whole import, beside the rows it changed: how it was meant to be read
-- (merge or overwrite), how many people it added and changed, and a hash of the file. The file itself is
-- kept nowhere. Written here, by the database, for the same reason the rest of the trail is: the
-- application role may not write the table, so no code path can write a different line or forget it.
CREATE FUNCTION record_person_import(p_detail jsonb) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF is_app_session() THEN
    IF app_role() IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'only the admin can import people' USING ERRCODE = '42501';
    END IF;
    IF (SELECT read_only FROM workspace) THEN
      RAISE EXCEPTION 'ALIMENTATION_RULE: this workspace is read-only while it is moved' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  INSERT INTO audit_log (table_name, row_id, action, actor, via, before, after)
  VALUES ('person_import', coalesce(p_detail ->> 'fileHash', ''), 'IMPORT', app_person(), app_via(), NULL, p_detail);
END $$;


CREATE TRIGGER workspace_audit AFTER INSERT OR UPDATE OR DELETE ON workspace
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER kitchen_locale_audit AFTER INSERT OR UPDATE OR DELETE ON kitchen_locale
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER person_audit AFTER INSERT OR UPDATE OR DELETE ON person
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER person_role_audit AFTER INSERT OR UPDATE OR DELETE ON person_role
  FOR EACH ROW EXECUTE FUNCTION audit_row('person_id,role');
CREATE TRIGGER policy_version_audit AFTER INSERT OR UPDATE OR DELETE ON policy_version
  FOR EACH ROW EXECUTE FUNCTION audit_row('effective_from');
CREATE TRIGGER rate_card_audit AFTER INSERT OR UPDATE OR DELETE ON rate_card
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER menu_audit AFTER INSERT OR UPDATE OR DELETE ON menu
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER diet_tag_audit AFTER INSERT OR UPDATE OR DELETE ON diet_tag
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER service_audit AFTER INSERT OR UPDATE OR DELETE ON service
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER catalogue_item_audit AFTER INSERT OR UPDATE OR DELETE ON catalogue_item
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER person_service_audit AFTER INSERT OR UPDATE OR DELETE ON person_service
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER menu_offer_audit AFTER INSERT OR UPDATE OR DELETE ON menu_offer
  FOR EACH ROW EXECUTE FUNCTION audit_row('menu_id,service_id,item_id');
CREATE TRIGGER menu_day_audit AFTER INSERT OR UPDATE OR DELETE ON menu_day
  FOR EACH ROW EXECUTE FUNCTION audit_row('menu_id,service_id,weekday');
CREATE TRIGGER rate_price_audit AFTER INSERT OR UPDATE OR DELETE ON rate_price
  FOR EACH ROW EXECUTE FUNCTION audit_row('card_id,item_id,service_id');
CREATE TRIGGER holiday_audit AFTER INSERT OR UPDATE OR DELETE ON holiday
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER log_entry_audit AFTER INSERT OR UPDATE OR DELETE ON log_entry
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER plate_version_audit AFTER INSERT OR UPDATE OR DELETE ON plate_version
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER special_audit AFTER INSERT OR UPDATE OR DELETE ON special
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER standing_change_audit AFTER INSERT OR UPDATE OR DELETE ON standing_change
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER plate_request_audit AFTER INSERT OR UPDATE OR DELETE ON plate_request
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER claim_audit AFTER INSERT OR UPDATE OR DELETE ON claim
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER claim_decision_audit AFTER INSERT OR UPDATE OR DELETE ON claim_decision
  FOR EACH ROW EXECUTE FUNCTION audit_row('claim_id');
CREATE TRIGGER claim_reversal_audit AFTER INSERT OR UPDATE OR DELETE ON claim_reversal
  FOR EACH ROW EXECUTE FUNCTION audit_row('claim_id');
CREATE TRIGGER settlement_audit AFTER INSERT OR UPDATE OR DELETE ON settlement
  FOR EACH ROW EXECUTE FUNCTION audit_row('id');
CREATE TRIGGER month_close_audit AFTER INSERT OR UPDATE OR DELETE ON month_close
  FOR EACH ROW EXECUTE FUNCTION audit_row('for_month,consumer_id');

-- ---------------------------------------------------------------------------
-- Who is asking. The platform knows the signed-in account; the workspace knows
-- which person that account is.

CREATE FUNCTION resolve_actor(p_account uuid) RETURNS TABLE (person_id uuid, role text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT p.id, r.role FROM person p JOIN person_role r ON r.person_id = p.id
         WHERE p.account_id = p_account AND p.status = 'ACTIVE' AND r.ended_at IS NULL $$;

-- Binds a sign-in account to a person once, when an invitation is accepted. The
-- platform has already checked the invitation.
CREATE FUNCTION bind_account(p_person uuid, p_account uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM person WHERE account_id = p_account AND id <> p_person) THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: that sign-in is already a person in this kitchen; give them more roles instead' USING ERRCODE = 'P0001';
  END IF;
  UPDATE person SET account_id = p_account
   WHERE id = p_person AND status = 'ACTIVE' AND (account_id IS NULL OR account_id = p_account);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: that person is already linked to another sign-in' USING ERRCODE = 'P0001';
  END IF;
END $$;

-- An automatic close, made on behalf of the workspace's own rule. The amounts
-- come from the engine; this checks the rule really has come due. A kitchen
-- without money writes the close without an amount, whatever it is given: the
-- month is locked and nothing is frozen.
CREATE FUNCTION system_close_month(p_month date, p_consumer uuid, p_meals integer, p_billed bigint) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  rule jsonb := policy_on(workspace_today()) -> 'monthClose';
  due  date;
  money boolean := (SELECT money_enabled FROM workspace);
BEGIN
  IF (SELECT read_only FROM workspace) THEN
    RETURN;
  END IF;
  IF rule ->> 'mode' IS DISTINCT FROM 'auto' THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: this workspace does not close months automatically' USING ERRCODE = 'P0001';
  END IF;
  due := (p_month + interval '1 month' - interval '1 day')::date + (rule ->> 'afterDays')::int;
  IF workspace_today() <= due THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: that month is not due to close yet' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO month_close (for_month, consumer_id, meals, billed, closed_on, closed_by)
  VALUES (p_month, p_consumer, p_meals, CASE WHEN money THEN p_billed END, workspace_today(), NULL)
  ON CONFLICT DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- Row-level security. With no role set, nothing matches.

ALTER TABLE workspace ENABLE ROW LEVEL SECURITY;
ALTER TABLE kitchen_locale ENABLE ROW LEVEL SECURITY;
ALTER TABLE person ENABLE ROW LEVEL SECURITY;
ALTER TABLE person_role ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE service ENABLE ROW LEVEL SECURITY;
ALTER TABLE diet_tag ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogue_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE person_service ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu_offer ENABLE ROW LEVEL SECURITY;
ALTER TABLE menu_day ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_card ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_price ENABLE ROW LEVEL SECURITY;
ALTER TABLE holiday ENABLE ROW LEVEL SECURITY;
ALTER TABLE log_entry ENABLE ROW LEVEL SECURITY;
ALTER TABLE plate_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE plate_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE plate_swap ENABLE ROW LEVEL SECURITY;
ALTER TABLE special ENABLE ROW LEVEL SECURITY;
ALTER TABLE standing_change ENABLE ROW LEVEL SECURITY;
ALTER TABLE plate_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_reversal ENABLE ROW LEVEL SECURITY;
ALTER TABLE settlement ENABLE ROW LEVEL SECURITY;
ALTER TABLE month_close ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY workspace_read ON workspace FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY workspace_admin_update ON workspace FOR UPDATE
  USING (role_may('setup.write') = 'all') WITH CHECK (role_may('setup.write') = 'all');

CREATE POLICY kitchen_locale_read ON kitchen_locale FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY kitchen_locale_admin_update ON kitchen_locale FOR UPDATE
  USING (role_may('setup.write') = 'all') WITH CHECK (role_may('setup.write') = 'all');

CREATE POLICY person_read ON person FOR SELECT USING (
  app_role() = 'admin' OR id = app_person() OR (app_role() = 'supplier' AND has_role(id, 'consumer', false)));
CREATE POLICY person_admin_insert ON person FOR INSERT WITH CHECK (role_may('people.manage') = 'all');
-- Who holds which role is the admin's to read and to change; a person reads their own, and the cook reads who the members are.
CREATE POLICY person_role_read ON person_role FOR SELECT USING (
  app_role() = 'admin' OR person_id = app_person() OR (app_role() = 'supplier' AND role = 'consumer'));
CREATE POLICY person_role_admin_insert ON person_role FOR INSERT WITH CHECK (role_may('people.manage') = 'all');
CREATE POLICY person_role_admin_update ON person_role FOR UPDATE
  USING (role_may('people.manage') = 'all') WITH CHECK (role_may('people.manage') = 'all');
CREATE POLICY person_admin_update ON person FOR UPDATE
  USING (role_may('people.manage') = 'all') WITH CHECK (role_may('people.manage') = 'all');

CREATE POLICY policy_read ON policy_version FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY policy_admin_insert ON policy_version FOR INSERT WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY policy_admin_replace ON policy_version FOR UPDATE
  USING (role_may('setup.write') = 'all' AND effective_from = workspace_today()) WITH CHECK (role_may('setup.write') = 'all');

CREATE POLICY diet_tag_read ON diet_tag FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY diet_tag_admin_insert ON diet_tag FOR INSERT WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY diet_tag_admin_update ON diet_tag FOR UPDATE
  USING (role_may('setup.write') = 'all') WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY service_read ON service FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY service_admin_insert ON service FOR INSERT WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY service_admin_update ON service FOR UPDATE
  USING (role_may('setup.write') = 'all') WITH CHECK (role_may('setup.write') = 'all');

CREATE POLICY item_read ON catalogue_item FOR SELECT USING (app_role() IS NOT NULL);
-- The cook adds a meal when making a special (the server allows no other use of it), and a dish when the kitchen
-- lets them edit plates. Never an extra, and never a price.
CREATE POLICY item_admin_insert ON catalogue_item FOR INSERT WITH CHECK (
  CASE kind
    WHEN 'meal' THEN role_may('item.add.meal') = 'all'
    WHEN 'dish' THEN role_may('item.add.dish') = 'all'
                  OR (role_may('item.add.dish') = 'rule' AND cook_edits_plates())
    ELSE role_may('item.add.extra') = 'all'
  END);
CREATE POLICY item_admin_update ON catalogue_item FOR UPDATE
  USING (role_may('setup.write') = 'all') WITH CHECK (role_may('setup.write') = 'all');

-- A member sees which services they take and no one else's.
CREATE POLICY person_service_read ON person_service FOR SELECT USING (
  app_role() IN ('admin', 'supplier') OR person_id = app_person());
CREATE POLICY person_service_admin_write ON person_service FOR ALL
  USING (role_may('people.manage') = 'all') WITH CHECK (role_may('people.manage') = 'all');
-- A day on a service that is on request is added or taken away by the person, a cook or an admin.
CREATE POLICY person_service_request_write ON person_service FOR ALL
  USING (
    (role_may('meals.days') = 'all' OR (role_may('meals.days') = 'own' AND person_id = app_person()))
    AND EXISTS (SELECT 1 FROM service sv WHERE sv.id = service_id AND sv.mode = 'request'))
  WITH CHECK (
    (role_may('meals.days') = 'all' OR (role_may('meals.days') = 'own' AND person_id = app_person()))
    AND EXISTS (SELECT 1 FROM service sv WHERE sv.id = service_id AND sv.mode = 'request'));

CREATE POLICY menu_read ON menu FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY menu_admin_insert ON menu FOR INSERT WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY menu_admin_delete ON menu FOR DELETE USING (role_may('setup.write') = 'all');
CREATE POLICY menu_offer_read ON menu_offer FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY menu_offer_admin_insert ON menu_offer FOR INSERT WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY menu_offer_admin_delete ON menu_offer FOR DELETE USING (role_may('setup.write') = 'all');
CREATE POLICY menu_day_read ON menu_day FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY menu_day_admin_insert ON menu_day FOR INSERT WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY menu_day_admin_delete ON menu_day FOR DELETE USING (role_may('setup.write') = 'all');

CREATE POLICY rate_card_read ON rate_card FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY rate_card_admin_insert ON rate_card FOR INSERT WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY rate_card_admin_delete ON rate_card FOR DELETE USING (role_may('setup.write') = 'all');
CREATE POLICY rate_price_read ON rate_price FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY rate_price_admin_insert ON rate_price FOR INSERT WITH CHECK (role_may('setup.write') = 'all');
CREATE POLICY rate_price_admin_delete ON rate_price FOR DELETE USING (role_may('setup.write') = 'all');

CREATE POLICY holiday_read ON holiday FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY holiday_admin_write ON holiday FOR ALL
  USING (role_may('setup.write') = 'all') WITH CHECK (role_may('setup.write') = 'all');

-- A consumer sees their own entries and the days the kitchen was off, because
-- those change their own bill.
CREATE POLICY log_read ON log_entry FOR SELECT USING (
  app_role() IN ('admin', 'supplier')
  OR (app_role() = 'consumer' AND (person_id = app_person() OR all_consumers)));
-- What each role may record is in role_action, one action for each kind of entry. 'own' is for oneself, and
-- 'rule' is the cook's extra for someone, when the kitchen's rule is that the cook records everything (the stamp
-- trigger checks a member's own plate change the same way). The case has to stay here, where the row is.
CREATE POLICY log_insert ON log_entry FOR INSERT WITH CHECK (
  CASE role_may(CASE action
                  WHEN 'Leave' THEN 'meals.skip'
                  WHEN 'Extra' THEN 'meals.extra'
                  WHEN 'Supplier Off' THEN 'meals.kitchen-off'
                  ELSE 'meals.plate'
                END)
    WHEN 'all' THEN true
    WHEN 'own' THEN person_id = app_person()
    WHEN 'rule' THEN plate_rule(on_date) = 'staff'
    ELSE false
  END);
-- Whoever recorded an entry may change or remove it. Someone else's takes a role that may correct it.
CREATE POLICY log_update ON log_entry FOR UPDATE
  USING (logged_by = app_person() OR role_may('meals.correct') = 'all'
         OR (action IN ('Plate', 'Extra', 'Join') AND role_may('meals.correct-plates') = 'all'))
  WITH CHECK (logged_by = app_person() OR role_may('meals.correct') = 'all'
         OR (action IN ('Plate', 'Extra', 'Join') AND role_may('meals.correct-plates') = 'all'));
CREATE POLICY log_delete ON log_entry FOR DELETE
  USING (logged_by = app_person() OR role_may('meals.correct') = 'all'
         OR (action IN ('Plate', 'Extra', 'Join') AND role_may('meals.correct-plates') = 'all'));

-- What a meal is made of: everyone reads it; the admin writes it, and the cook when the kitchen lets them edit
-- plates. A plate still ahead is replaced by deleting it and writing it again.
CREATE POLICY plate_version_read ON plate_version FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY plate_version_insert ON plate_version FOR INSERT WITH CHECK (
  role_may('plate.edit') = 'all' OR (role_may('plate.edit') = 'rule' AND cook_edits_plates()));
CREATE POLICY plate_version_delete ON plate_version FOR DELETE USING (
  role_may('plate.edit') = 'all' OR (role_may('plate.edit') = 'rule' AND cook_edits_plates()));
CREATE POLICY plate_line_read ON plate_line FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY plate_line_insert ON plate_line FOR INSERT WITH CHECK (
  role_may('plate.edit') = 'all' OR (role_may('plate.edit') = 'rule' AND cook_edits_plates()));
CREATE POLICY plate_line_delete ON plate_line FOR DELETE USING (
  role_may('plate.edit') = 'all' OR (role_may('plate.edit') = 'rule' AND cook_edits_plates()));
CREATE POLICY plate_swap_read ON plate_swap FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY plate_swap_insert ON plate_swap FOR INSERT WITH CHECK (
  role_may('plate.edit') = 'all' OR (role_may('plate.edit') = 'rule' AND cook_edits_plates()));
CREATE POLICY plate_swap_delete ON plate_swap FOR DELETE USING (
  role_may('plate.edit') = 'all' OR (role_may('plate.edit') = 'rule' AND cook_edits_plates()));

-- Specials are the kitchen's, so everyone reads them (the server sends a price only to those it is for).
CREATE POLICY special_read ON special FOR SELECT USING (app_role() IS NOT NULL);
CREATE POLICY special_write ON special FOR ALL
  USING (role_may('special.write') = 'all') WITH CHECK (role_may('special.write') = 'all');

-- A regular change is read by the person it is for and by staff. Staff write any; a member writes their own only
-- when the kitchen's rule lets them, and may end their own whatever the rule (ending only reduces what differs).
CREATE POLICY standing_read ON standing_change FOR SELECT USING (
  app_role() IN ('admin', 'supplier') OR person_id = app_person());
CREATE POLICY standing_insert ON standing_change FOR INSERT WITH CHECK (
  role_may('standing.set') = 'all'
  OR (role_may('standing.set') = 'rule' AND person_id = app_person() AND plate_rule(from_date) = 'direct'));
CREATE POLICY standing_update ON standing_change FOR UPDATE
  USING (role_may('standing.end') = 'all' OR (role_may('standing.end') = 'own' AND person_id = app_person()))
  WITH CHECK (role_may('standing.end') = 'all' OR (role_may('standing.end') = 'own' AND person_id = app_person()));
CREATE POLICY standing_delete ON standing_change FOR DELETE USING (
  role_may('standing.end') = 'all' OR (role_may('standing.end') = 'own' AND person_id = app_person()));

-- An ask is read by the person and by staff; made by the person; moved on by the trigger.
CREATE POLICY request_read ON plate_request FOR SELECT USING (
  app_role() IN ('admin', 'supplier') OR person_id = app_person());
CREATE POLICY request_insert ON plate_request FOR INSERT WITH CHECK (
  role_may('request.make') = 'own' AND person_id = app_person());
CREATE POLICY request_update ON plate_request FOR UPDATE
  USING (role_may('request.decide') = 'all' OR person_id = app_person())
  WITH CHECK (role_may('request.decide') = 'all' OR person_id = app_person());

CREATE POLICY claim_read ON claim FOR SELECT USING (
  app_role() IN ('admin', 'supplier') OR consumer_id = app_person());
CREATE POLICY claim_insert ON claim FOR INSERT WITH CHECK (
  role_may('claim.make') = 'all' OR (role_may('claim.make') = 'own' AND consumer_id = app_person()));
-- Withdrawing a claim is allowed only while nobody has decided it.
CREATE POLICY claim_delete ON claim FOR DELETE USING (
  (role_may('claim.make') = 'all' OR consumer_id = app_person())
  AND NOT EXISTS (SELECT 1 FROM claim_decision d WHERE d.claim_id = claim.id));

CREATE POLICY decision_read ON claim_decision FOR SELECT USING (
  app_role() IN ('admin', 'supplier')
  OR EXISTS (SELECT 1 FROM claim c WHERE c.id = claim_id AND c.consumer_id = app_person()));
CREATE POLICY decision_supplier_insert ON claim_decision FOR INSERT WITH CHECK (role_may('claim.decide') <> 'none');

CREATE POLICY reversal_read ON claim_reversal FOR SELECT USING (
  app_role() IN ('admin', 'supplier')
  OR EXISTS (SELECT 1 FROM claim c WHERE c.id = claim_id AND c.consumer_id = app_person()));
-- The admin reverses any decision. The cook takes back their own, on the day they made it.
CREATE POLICY reversal_insert ON claim_reversal FOR INSERT WITH CHECK (
  role_may('claim.reverse') = 'all'
  OR (role_may('claim.reverse') = 'own' AND EXISTS (
    SELECT 1 FROM claim_decision d
    WHERE d.claim_id = claim_reversal.claim_id
      AND d.decided_by = app_person()
      AND (d.decided_at AT TIME ZONE (SELECT time_zone FROM workspace))::date = workspace_today())));

CREATE POLICY settlement_read ON settlement FOR SELECT USING (
  app_role() IN ('admin', 'supplier') OR consumer_id = app_person());
CREATE POLICY settlement_admin_insert ON settlement FOR INSERT WITH CHECK (role_may('settlement.record') = 'all');

CREATE POLICY close_read ON month_close FOR SELECT USING (
  app_role() IN ('admin', 'supplier') OR consumer_id = app_person());
CREATE POLICY close_admin_insert ON month_close FOR INSERT WITH CHECK (role_may('month.close') = 'all');
CREATE POLICY close_admin_delete ON month_close FOR DELETE USING (role_may('month.close') = 'all');

CREATE POLICY audit_admin_read ON audit_log FOR SELECT USING (role_may('audit.read') = 'all');
-- Everyone sees what was done to their own records, so the person a change affects is never the one person who
-- cannot see it:
--   * a member reads the trail of their own entries, claims, decisions, settlements, month closes and own person row,
--     of their own regular changes and asks, of the prices, the menu, the plates, the specials, what is served and
--     the rules and holidays everyone is billed by, and of the services they take;
--   * the cook reads the trail of everything they can already read (entries, claims, decisions, settlements, closes,
--     prices, the menu, what is served, who takes what, rules and holidays), but not of people;
--   * both read the roles they themselves were given or had ended.
CREATE POLICY audit_member_read ON audit_log FOR SELECT USING (
  app_role() = 'consumer' AND (
    (table_name = 'log_entry'
       AND (coalesce(after, before) ->> 'person_id' = app_person()::text
            OR coalesce(after, before) ->> 'all_consumers' = 'true'))
    OR (table_name IN ('claim', 'settlement', 'month_close')
       AND coalesce(after, before) ->> 'consumer_id' = app_person()::text)
    OR (table_name IN ('claim_decision', 'claim_reversal')
       AND EXISTS (SELECT 1 FROM claim c WHERE c.id::text = audit_log.row_id AND c.consumer_id = app_person()))
    OR (table_name = 'person' AND row_id = app_person()::text)
    OR (table_name = 'person_role'
       AND coalesce(after, before) ->> 'person_id' = app_person()::text)
    OR (table_name = 'person_service'
       AND coalesce(after, before) ->> 'person_id' = app_person()::text)
    OR (table_name IN ('standing_change', 'plate_request')
       AND coalesce(after, before) ->> 'person_id' = app_person()::text)
    OR table_name IN ('rate_card', 'rate_price', 'menu', 'menu_offer', 'menu_day', 'service', 'catalogue_item',
                      'policy_version', 'holiday', 'archive_cut', 'plate_version', 'special')));

CREATE POLICY audit_supplier_read ON audit_log FOR SELECT USING (
  app_role() = 'supplier' AND ((table_name = 'person_role'
       AND coalesce(after, before) ->> 'person_id' = app_person()::text)
    OR table_name IN
    ('log_entry', 'claim', 'claim_decision', 'claim_reversal', 'settlement', 'month_close',
     'rate_card', 'rate_price', 'menu', 'menu_offer', 'menu_day', 'service', 'catalogue_item', 'person_service',
     'policy_version', 'holiday', 'archive_cut', 'plate_version', 'special', 'standing_change', 'plate_request')));

-- ---------------------------------------------------------------------------
-- Privileges for the application role. Everything not listed is refused, which
-- is what makes decisions, settlements and prices append-only even before the
-- triggers are consulted.

-- How far this database has been migrated; the application role may ask, not change.
CREATE FUNCTION schema_version() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT coalesce(max(version), 0) FROM schema_migration $$;

CREATE FUNCTION grant_to_app(p_privileges text, p_table regclass) RETURNS void
  LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('GRANT %s ON %s TO %I', p_privileges, p_table, (SELECT value FROM meta WHERE key = 'app_role'));
END $$;

-- Postgres lets every role execute a new function. Here nothing is executable unless
-- it is granted on purpose, below. This is done with an explicit revoke, not with
-- default privileges, so it never changes how anything else in the database behaves.
-- Every migration that adds a function must end with the same revoke and its own grants.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

DO $$
DECLARE
  app text := (SELECT value FROM meta WHERE key = 'app_role');
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', app);
  EXECUTE format('GRANT EXECUTE ON FUNCTION app_role(), app_person(), is_app_session(), workspace_today(), '
                 'policy_on(date), policy_billing_on(date), is_working_day(date), month_closed(date, uuid), close_blocks_admin(date), person_billing(uuid), has_role(uuid, text, boolean), roles_of(uuid), role_may(text), entry_logged_as(uuid), '
                 'enrolled_on(uuid, uuid, date), enrolment_locked(uuid, date, date), '
                 'plate_rule(date), cook_edits_plates(), meal_served(uuid, date), plate_in_force(uuid, date), plate_orphans(uuid), special_parts(uuid, date, boolean), '
                 'record_person_import(jsonb), cook_names(), '
                 'resolve_actor(uuid), bind_account(uuid, uuid), system_close_month(date, uuid, integer, bigint), schema_version() TO %I', app);
END $$;

SELECT grant_to_app('SELECT', 'meta');
SELECT grant_to_app('SELECT, UPDATE', 'workspace');
SELECT grant_to_app('SELECT, UPDATE', 'kitchen_locale');
SELECT grant_to_app('SELECT, INSERT, UPDATE', 'person');
SELECT grant_to_app('SELECT, INSERT, UPDATE', 'person_role');
SELECT grant_to_app('SELECT, INSERT', 'policy_version');
SELECT grant_to_app('UPDATE (doc, billing_from)', 'policy_version');
SELECT grant_to_app('SELECT, INSERT, UPDATE', 'service');
SELECT grant_to_app('SELECT, INSERT, UPDATE', 'diet_tag');
SELECT grant_to_app('SELECT, INSERT, UPDATE', 'catalogue_item');
SELECT grant_to_app('SELECT, INSERT, UPDATE, DELETE', 'person_service');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'menu');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'menu_offer');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'menu_day');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'rate_card');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'rate_price');
SELECT grant_to_app('SELECT, INSERT, UPDATE, DELETE', 'holiday');
SELECT grant_to_app('SELECT, INSERT, UPDATE, DELETE', 'log_entry');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'plate_version');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'plate_line');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'plate_swap');
SELECT grant_to_app('SELECT, INSERT, UPDATE, DELETE', 'special');
SELECT grant_to_app('SELECT, INSERT, UPDATE, DELETE', 'standing_change');
SELECT grant_to_app('SELECT, INSERT, UPDATE', 'plate_request');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'claim');
SELECT grant_to_app('SELECT, INSERT', 'claim_decision');
SELECT grant_to_app('SELECT, INSERT', 'claim_reversal');
SELECT grant_to_app('SELECT, INSERT', 'settlement');
SELECT grant_to_app('SELECT, INSERT, DELETE', 'month_close');
SELECT grant_to_app('SELECT', 'audit_log');

-- The caps of a workspace are set by the platform, not from inside it.
--
-- A free workspace lives under a people cap and a record cap (workspace.people_cap, workspace.row_cap), and an
-- operator may change them for one kitchen. The admin of a workspace may update the workspace row (its name, its
-- time zone, its rules), and until now nothing in the database said that two of its columns are not theirs to
-- change: the application never writes them, but a guard that rests on the application never writing is not a
-- guard. The owner role (the platform, which makes and moves workspaces and sets their limits) may change them;
-- a session of the application role may not, whatever role it holds in the workspace.
--
-- Every change the owner makes is in the audit trail with the workspace row as it was and as it is.

CREATE FUNCTION keep_caps() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF is_app_session()
     AND (NEW.people_cap IS DISTINCT FROM OLD.people_cap OR NEW.row_cap IS DISTINCT FROM OLD.row_cap) THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: the limits of a workspace are set by the platform, not from inside it' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER workspace_keep_caps BEFORE UPDATE ON workspace
  FOR EACH ROW EXECUTE FUNCTION keep_caps();

-- A kitchen without money.
--
-- Whether a kitchen puts a price on its meals is chosen when it is made (workspace.money_enabled) and never
-- changes: not from inside the kitchen, and not by the platform either. A kitchen without money keeps no
-- prices, claims, decisions, reversals, settlements or billed amounts, and the database refuses to hold them
-- whoever is writing, the owner who imports a moved kitchen included. Menus, people, the log, holidays and
-- the rules are the same for both kinds, and a close without an amount is the lock on a month that both
-- can have.

-- The kitchen's own answer, readable by the application role without a role in the workspace (the platform
-- asks it when a kitchen is first served). A database with no workspace yet answers yes: nothing is refused
-- before the kitchen's row exists.
CREATE FUNCTION money_enabled() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT coalesce((SELECT money_enabled FROM workspace), true) $$;

CREATE FUNCTION keep_money_enabled() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.money_enabled IS DISTINCT FROM OLD.money_enabled THEN
    RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: whether a kitchen tracks money is chosen when it is made and cannot change' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER workspace_keep_money_enabled BEFORE UPDATE ON workspace
  FOR EACH ROW EXECUTE FUNCTION keep_money_enabled();

CREATE FUNCTION guard_money() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT money_enabled() THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: this kitchen does not track money' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER rate_card_guard_money BEFORE INSERT OR UPDATE OR DELETE ON rate_card
  FOR EACH ROW EXECUTE FUNCTION guard_money();
CREATE TRIGGER rate_price_guard_money BEFORE INSERT OR UPDATE OR DELETE ON rate_price
  FOR EACH ROW EXECUTE FUNCTION guard_money();
CREATE TRIGGER claim_guard_money BEFORE INSERT OR UPDATE OR DELETE ON claim
  FOR EACH ROW EXECUTE FUNCTION guard_money();
CREATE TRIGGER claim_decision_guard_money BEFORE INSERT OR UPDATE OR DELETE ON claim_decision
  FOR EACH ROW EXECUTE FUNCTION guard_money();
CREATE TRIGGER claim_reversal_guard_money BEFORE INSERT OR UPDATE OR DELETE ON claim_reversal
  FOR EACH ROW EXECUTE FUNCTION guard_money();
CREATE TRIGGER settlement_guard_money BEFORE INSERT OR UPDATE OR DELETE ON settlement
  FOR EACH ROW EXECUTE FUNCTION guard_money();

-- A close of a kitchen without money has no amount; a close made by a person in one that tracks money has.
-- (A close with no amount may arrive in a money kitchen by import, as the owner, from a kitchen that had no
-- money: it locks the month and freezes nothing.)
CREATE FUNCTION guard_close() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.billed IS NOT NULL AND NOT money_enabled() THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: this kitchen does not track money, so a close freezes no amount' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.billed IS NULL AND money_enabled() AND is_app_session() THEN
    RAISE EXCEPTION 'ALIMENTATION_RULE: a close in a kitchen that tracks money needs its billed amount' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER month_close_guard_close BEFORE INSERT OR UPDATE ON month_close
  FOR EACH ROW EXECUTE FUNCTION guard_close();

-- The currency is locked once an amount has been written in it. A rate card, a claim, a settlement, a close that
-- froze an amount, or a balance carried over from handed-over months each has money in the currency, and a changed
-- code or symbol or number of places would read every one of them wrongly. A kitchen without money has none of these,
-- so it may still change its mind. Everything else in the region only changes how things are shown.
CREATE FUNCTION currency_in_use() RETURNS boolean
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM rate_card) OR EXISTS (SELECT 1 FROM claim) OR EXISTS (SELECT 1 FROM settlement)
      OR EXISTS (SELECT 1 FROM month_close WHERE billed IS NOT NULL) OR EXISTS (SELECT 1 FROM opening_balance);
END $$;

CREATE FUNCTION keep_currency() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF (NEW.currency_code, NEW.currency_symbol, NEW.minor_digits)
       IS DISTINCT FROM (OLD.currency_code, OLD.currency_symbol, OLD.minor_digits) AND currency_in_use() THEN
    RAISE EXCEPTION 'ALIMENTATION_LOCKED: the currency cannot change once prices, payments or bills exist in it' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kitchen_locale_keep_currency BEFORE UPDATE ON kitchen_locale
  FOR EACH ROW EXECUTE FUNCTION keep_currency();

-- ---------------------------------------------------------------------------
-- Months that were handed over and removed. A cut records that every month up to its through_month left, in
-- a chain by checksum so a missing backup can be seen. A kitchen that tracks money carries, per person, what
-- they owed on the first day of the first live month. Both are append-only. The function that removes the
-- months, and the refusal to write into them, come with the retention step.

CREATE TABLE opening_balance (
  person_id    uuid NOT NULL REFERENCES person (id),
  as_of_month  date NOT NULL CHECK (extract(day FROM as_of_month) = 1),
  -- billed - paid over every earlier month: signed, so arrears are positive and a credit is negative.
  balance      bigint NOT NULL,
  billed_total paise NOT NULL,
  paid_total   paise NOT NULL,
  PRIMARY KEY (person_id, as_of_month)
);

CREATE TABLE archive_cut (
  through_month date PRIMARY KEY CHECK (extract(day FROM through_month) = 1),
  prior_through date REFERENCES archive_cut (through_month),
  prior_digest  char(64),
  bundle_digest char(64) NOT NULL,
  slice_hash    char(64) NOT NULL,
  counts        jsonb NOT NULL,
  -- Null once the person who confirmed it has been erased.
  cut_by        uuid REFERENCES person (id),
  cut_at        timestamptz NOT NULL DEFAULT now(),
  CHECK ((prior_through IS NULL) = (prior_digest IS NULL))
);

CREATE TRIGGER opening_balance_append_only BEFORE UPDATE OR DELETE ON opening_balance
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER archive_cut_append_only BEFORE UPDATE OR DELETE ON archive_cut
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER opening_balance_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON opening_balance
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER archive_cut_read_only BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON archive_cut
  FOR EACH STATEMENT EXECUTE FUNCTION guard_read_only();
CREATE TRIGGER opening_balance_audit AFTER INSERT OR UPDATE OR DELETE ON opening_balance
  FOR EACH ROW EXECUTE FUNCTION audit_row('person_id,as_of_month');
CREATE TRIGGER archive_cut_audit AFTER INSERT OR UPDATE OR DELETE ON archive_cut
  FOR EACH ROW EXECUTE FUNCTION audit_row('through_month');
-- A kitchen without money carries no balance.
CREATE TRIGGER opening_balance_guard_money BEFORE INSERT OR UPDATE OR DELETE ON opening_balance
  FOR EACH ROW EXECUTE FUNCTION guard_money();

ALTER TABLE opening_balance ENABLE ROW LEVEL SECURITY;
ALTER TABLE archive_cut ENABLE ROW LEVEL SECURITY;
CREATE POLICY opening_read ON opening_balance FOR SELECT USING (
  app_role() IN ('admin', 'supplier') OR person_id = app_person());
CREATE POLICY archive_cut_read ON archive_cut FOR SELECT USING (app_role() IS NOT NULL);
SELECT grant_to_app('SELECT', 'opening_balance');
SELECT grant_to_app('SELECT', 'archive_cut');

-- Nothing can be written into the archived past, the owner included. A row for a month at or before the
-- latest cut would be a row the kept bundle does not hold and the opening balances do not count. Late
-- payments are recorded on the first live month. Fires first, so it is the answer given whatever else is wrong.
CREATE FUNCTION refuse_archived() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  cut date;
BEGIN
  SELECT max(through_month) INTO cut FROM archive_cut;
  IF cut IS NOT NULL AND date_trunc('month', (to_jsonb(NEW) ->> TG_ARGV[0])::date)::date <= cut THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVED: months up to % were handed over and removed; record it on the first live month', to_char(cut, 'YYYY-MM') USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER log_entry_0_refuse_archived BEFORE INSERT OR UPDATE ON log_entry
  FOR EACH ROW EXECUTE FUNCTION refuse_archived('on_date');
CREATE TRIGGER special_0_refuse_archived BEFORE INSERT OR UPDATE ON special
  FOR EACH ROW EXECUTE FUNCTION refuse_archived('on_date');
CREATE TRIGGER plate_request_0_refuse_archived BEFORE INSERT OR UPDATE ON plate_request
  FOR EACH ROW EXECUTE FUNCTION refuse_archived('on_date');
-- A regular change that begins in a month that was handed over cannot be made. (It may end later: the update
-- of its last day is not a write into the past.)
CREATE TRIGGER standing_change_0_refuse_archived BEFORE INSERT ON standing_change
  FOR EACH ROW EXECUTE FUNCTION refuse_archived('from_date');
CREATE TRIGGER claim_0_refuse_archived BEFORE INSERT OR UPDATE ON claim
  FOR EACH ROW EXECUTE FUNCTION refuse_archived('for_month');
CREATE TRIGGER settlement_0_refuse_archived BEFORE INSERT OR UPDATE ON settlement
  FOR EACH ROW EXECUTE FUNCTION refuse_archived('for_month');
CREATE TRIGGER month_close_0_refuse_archived BEFORE INSERT OR UPDATE ON month_close
  FOR EACH ROW EXECUTE FUNCTION refuse_archived('for_month');

-- The checksum of the rows a cut through `p_through` would remove, as the database holds them: each table
-- in a fixed order, its rows as JSON in key order. The platform computes it when it offers the months for
-- download and the cut computes it again before it deletes anything, so a change in between is caught.
CREATE FUNCTION archive_slice_hash(p_through date) RETURNS text
  LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  SELECT encode(sha256(convert_to(concat_ws(E'\n',
    'audit_log', (SELECT coalesce(string_agg(to_jsonb(a)::text, E'\n' ORDER BY a.id), '') FROM audit_log a
                   WHERE archive_row_month('audit_log', to_jsonb(a)) <= p_through),
    'claim_reversal', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.claim_id), '') FROM claim_reversal x
                        WHERE x.claim_id IN (SELECT id FROM claim WHERE for_month <= p_through)),
    'claim_decision', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.claim_id), '') FROM claim_decision x
                        WHERE x.claim_id IN (SELECT id FROM claim WHERE for_month <= p_through)),
    'claim', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id), '') FROM claim x
               WHERE x.for_month <= p_through),
    'settlement', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id), '') FROM settlement x
                    WHERE x.for_month <= p_through),
    'month_close', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.for_month, x.consumer_id), '') FROM month_close x
                     WHERE x.for_month <= p_through),
    'log_entry', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id), '') FROM log_entry x
                   WHERE x.on_date < (p_through + interval '1 month')::date),
    'special', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id), '') FROM special x
                 WHERE x.on_date < (p_through + interval '1 month')::date),
    'plate_request', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id), '') FROM plate_request x
                       WHERE x.on_date < (p_through + interval '1 month')::date),
    'standing_change', (SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY x.id), '') FROM standing_change x
                         WHERE x.to_date < (p_through + interval '1 month')::date)
  ), 'UTF8')), 'hex')
$$;

-- Hands months over: removes every month up to and including p_through, writes one opening balance per
-- person (money kitchens only) and one archive_cut, in this one transaction. Only the platform role may call
-- it. It does not trust its caller: it checks again that the months may go (the rules of the design's
-- section 2 that the database can see), that the rows about to go hash to what the backup was made from, and
-- that exactly the counted rows were removed. Anything else raises and the whole transaction rolls back.
-- Whether every later statement comes out the same is compared by the platform before it commits.
CREATE FUNCTION archive_cut_apply(p_through date, p_keep integer, p_digest char(64), p_slice_hash char(64),
    p_prior_digest char(64), p_counts jsonb, p_by uuid, p_openings jsonb)
RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  today     date := workspace_today();
  keep      integer := least(60, greatest(13, coalesce(p_keep, 24)));
  last_cut  date;
  last_digest text;
  span_from date;
  money     boolean;
  got       jsonb := '{}'::jsonb;
  removed   bigint;
  t         text;
  w         text;
BEGIN
  IF is_app_session() THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_FORBIDDEN: only the platform may hand months over' USING ERRCODE = 'P0001';
  END IF;
  LOCK TABLE log_entry, special, plate_request, standing_change, claim, claim_decision, claim_reversal, settlement,
             month_close, audit_log, person, archive_cut, opening_balance IN SHARE ROW EXCLUSIVE MODE;
  SELECT money_enabled INTO money FROM workspace;
  IF money IS NULL THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: not_a_workspace' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT read_only FROM workspace) THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: read_only' USING ERRCODE = 'P0001';
  END IF;

  -- Rule 1: a whole month, after every month already handed over (so nothing is left in between).
  IF p_through IS NULL OR extract(day FROM p_through) <> 1 THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: not_a_month' USING ERRCODE = 'P0001';
  END IF;
  SELECT through_month, bundle_digest INTO last_cut, last_digest
    FROM archive_cut ORDER BY through_month DESC LIMIT 1;
  IF last_cut IS NOT NULL AND p_through <= last_cut THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: already_archived' USING ERRCODE = 'P0001';
  END IF;
  IF p_prior_digest IS DISTINCT FROM last_digest THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: wrong_chain' USING ERRCODE = 'P0001';
  END IF;
  -- Rule 2: at least `keep` full months besides the current one stay, and never fewer than 13.
  IF p_through > (date_trunc('month', today) - make_interval(months => keep + 1))::date THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: too_recent' USING ERRCODE = 'P0001';
  END IF;
  span_from := coalesce((last_cut + interval '1 month')::date, DATE '0001-01-01');

  -- Rule 3: every consumer active in a month of the span has a close for it.
  IF EXISTS (
    SELECT 1
      FROM person p
      CROSS JOIN LATERAL generate_series(0,
             (extract(year FROM p_through)::int * 12 + extract(month FROM p_through)::int)
             - (extract(year FROM greatest(date_trunc('month', p.active_from)::date, span_from))::int * 12
                + extract(month FROM greatest(date_trunc('month', p.active_from)::date, span_from))::int)) AS g(i)
     WHERE has_role(p.id, 'consumer', false) AND p.active_from IS NOT NULL
       AND (greatest(date_trunc('month', p.active_from)::date, span_from) + make_interval(months => g.i))::date
             <= coalesce(date_trunc('month', p.active_to)::date, p_through)
       AND NOT EXISTS (
         SELECT 1 FROM month_close c
          WHERE c.consumer_id = p.id
            AND c.for_month = (greatest(date_trunc('month', p.active_from)::date, span_from) + make_interval(months => g.i))::date)
  ) THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: not_closed' USING ERRCODE = 'P0001';
  END IF;
  -- Rule 4: every claim has a decision, and no query or dispute is left open.
  IF EXISTS (SELECT 1 FROM claim c WHERE c.for_month <= p_through
               AND NOT EXISTS (SELECT 1 FROM claim_decision d WHERE d.claim_id = c.id)) THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: pending_claim' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (
      SELECT c.consumer_id, c.for_month, 1 AS n
        FROM claim c JOIN claim_decision d ON d.claim_id = c.id
       WHERE c.for_month <= p_through AND d.decision = 'Disputed'
         AND NOT EXISTS (SELECT 1 FROM claim_reversal r WHERE r.claim_id = c.id)
      UNION ALL
      SELECT s.consumer_id, s.for_month, CASE s.type WHEN 'Query' THEN 1 ELSE -1 END
        FROM settlement s WHERE s.for_month <= p_through AND s.type IN ('Query', 'Query Resolved')
    ) q GROUP BY consumer_id, for_month HAVING sum(n) > 0
  ) THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: open_query' USING ERRCODE = 'P0001';
  END IF;
  -- Rules 5 and 6 (that nothing changed after a close, and that every frozen amount is still what the month
  -- comes to) need the billing engine. The platform checks them before it offers the months and compares
  -- every later statement before and after, in this transaction, before it commits.

  -- The rows that are about to go are the ones the admin's backup was made from.
  IF archive_slice_hash(p_through) IS DISTINCT FROM p_slice_hash THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: hash_mismatch' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('alimentation.archiving', p_through::text, true);
  -- A regular change that carries on past the cut keeps its own days; the ask it came from goes with its month,
  -- so it forgets which it was.
  UPDATE standing_change SET request_id = NULL
   WHERE request_id IN (SELECT id FROM plate_request WHERE on_date < (p_through + interval '1 month')::date);
  -- The audit rows go first, while the rows they describe are still here to say which month they are of.
  FOR t, w IN
    SELECT * FROM (VALUES
      ('audit_log', 'archive_row_month(''audit_log'', to_jsonb(audit_log)) <= $1'),
      ('claim_reversal', 'claim_id IN (SELECT id FROM claim WHERE for_month <= $1)'),
      ('claim_decision', 'claim_id IN (SELECT id FROM claim WHERE for_month <= $1)'),
      ('claim', 'for_month <= $1'),
      ('settlement', 'for_month <= $1'),
      ('month_close', 'for_month <= $1'),
      ('log_entry', 'on_date < ($1 + interval ''1 month'')::date'),
      ('standing_change', 'to_date < ($1 + interval ''1 month'')::date'),
      ('special', 'on_date < ($1 + interval ''1 month'')::date'),
      ('plate_request', 'on_date < ($1 + interval ''1 month'')::date')
    ) AS v(t, w)
  LOOP
    EXECUTE format('DELETE FROM %I WHERE %s', t, w) USING p_through;
    GET DIAGNOSTICS removed = ROW_COUNT;
    IF (p_counts ->> t)::bigint IS DISTINCT FROM removed THEN
      RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: count_mismatch' USING ERRCODE = 'P0001', DETAIL = t;
    END IF;
    got := got || jsonb_build_object(t, removed);
  END LOOP;
  PERFORM set_config('alimentation.archiving', '', true);

  IF money THEN
    INSERT INTO opening_balance (person_id, as_of_month, balance, billed_total, paid_total)
    SELECT (x ->> 'person_id')::uuid, (p_through + interval '1 month')::date,
           (x ->> 'balance')::bigint, (x ->> 'billed_total')::bigint, (x ->> 'paid_total')::bigint
      FROM jsonb_array_elements(coalesce(p_openings, '[]'::jsonb)) x;
  ELSIF jsonb_array_length(coalesce(p_openings, '[]'::jsonb)) > 0 THEN
    RAISE EXCEPTION 'ALIMENTATION_ARCHIVE_REFUSED: meals_only_opening' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO archive_cut (through_month, prior_through, prior_digest, bundle_digest, slice_hash, counts, cut_by)
  VALUES (p_through, last_cut, last_digest, p_digest, p_slice_hash, got, p_by);
  RETURN got;
END $$;
REVOKE ALL ON FUNCTION archive_cut_apply(date, integer, char, char, char, jsonb, uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION archive_slice_hash(date) FROM PUBLIC;

-- No function is executable by everyone.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

DO $$
DECLARE
  app text := (SELECT value FROM meta WHERE key = 'app_role');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION money_enabled(), currency_in_use() TO %I', app);
END $$;
