-- Control database.
--
-- The platform's own records: who can sign in, which workspaces exist and where
-- their databases are, the keys that make a workspace's personal data readable,
-- invitations, and daily usage counts. Nothing about a workspace's meals or money
-- lives here, and nothing here names a person other than by their sign-in email.
--
-- The role that runs this file owns every object; the application role named in
-- alimentation.app_role gets the privileges granted at the end.

CREATE TABLE account (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  idp_issuer    text NOT NULL,
  idp_sub       text NOT NULL,
  email         text NOT NULL CHECK (email = lower(email) AND position('@' IN email) > 1),
  display_name  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  UNIQUE (idp_issuer, idp_sub)
);
CREATE UNIQUE INDEX account_email ON account (email);

CREATE TABLE workspace (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  slug             text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  display_name     text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  state            text NOT NULL DEFAULT 'ACTIVE'
                     CHECK (state IN ('ACTIVE', 'MIGRATING', 'ARCHIVING', 'MOVED', 'WIPING')),
  -- {"kind": "pg-database" | "neon-project" | "external", "data": {...}}
  placement        jsonb NOT NULL,
  -- The workspace database's connection strings, encrypted under the master key.
  dsn_enc          bytea NOT NULL,
  -- The keys that make personal data readable and logs linkable, wrapped by the
  -- master key. Setting these to null is what "destroy the key" means.
  data_key_wrapped bytea,
  log_key_wrapped  bytea,
  time_zone        text NOT NULL DEFAULT 'Asia/Kolkata',
  -- The caps this workspace lives under: see packages/core limits.ts.
  limits           jsonb NOT NULL,
  over_since       date,
  -- What the daily look at the kitchen's older months found, kept as metadata only: its state (none, due,
  -- offered, overdue), the first month still live, counts, and the one extension of the grace a hand-over under
  -- way may earn. It holds no name and no figure from the kitchen, and is written by housekeeping alone.
  retention        jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Full months of history the kitchen keeps live besides the current one (the window older months are handed
  -- over from). Set by its admin; the workspace database refuses a cut that leaves fewer than 13 whatever this says.
  keep_months      integer NOT NULL DEFAULT 24 CHECK (keep_months BETWEEN 13 AND 60),
  -- When it entered its current state; a move that stalls is found by this.
  state_since      timestamptz NOT NULL DEFAULT now(),
  -- Where the workspace went, after a move.
  moved_to_url     text,
  moved_at         timestamptz,
  created_by       uuid REFERENCES account (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (state = 'WIPING' OR (data_key_wrapped IS NOT NULL AND log_key_wrapped IS NOT NULL))
);

-- Which person an account is, in which workspace, in which role. One human can be
-- both admin and supplier of their own kitchen: one person there, with a row here for each role they hold.
CREATE TABLE membership (
  account_id   uuid NOT NULL REFERENCES account (id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  person_id    uuid NOT NULL,
  role         text NOT NULL CHECK (role IN ('admin', 'supplier', 'consumer')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, workspace_id, role)
);
CREATE INDEX membership_workspace ON membership (workspace_id);

-- An invitation names an email and the person waiting for it (who holds the roles). Only a
-- hash of the token is kept.
CREATE TABLE invite (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  person_id    uuid NOT NULL,
  email        text NOT NULL CHECK (email = lower(email)),
  token_hash   bytea NOT NULL UNIQUE,
  -- Made when a workspace arrives from elsewhere: bound to the person who signs in
  -- with a verified matching email, with no link to follow.
  auto         boolean NOT NULL DEFAULT false,
  expires_at   timestamptz NOT NULL,
  accepted_at  timestamptz,
  created_by   uuid REFERENCES account (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invite_workspace ON invite (workspace_id);

-- A workspace database that has been moved away from and waits out the undo window
-- before it is destroyed. The credentials are kept encrypted, only to destroy it.
-- Its personal data is sealed under the keys kept here, not under the workspace's
-- current ones, so destroying these two is what makes the old copy unreadable.
CREATE TABLE retired_database (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id     uuid NOT NULL,
  placement        jsonb NOT NULL,
  dsn_enc          bytea NOT NULL,
  data_key_wrapped bytea,
  log_key_wrapped  bytea,
  retired_at       timestamptz NOT NULL DEFAULT now(),
  destroy_after    timestamptz NOT NULL,
  destroyed_at     timestamptz
);

CREATE TABLE usage_daily (
  workspace_id uuid NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  day          date NOT NULL,
  requests     integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
  rejected     integer NOT NULL DEFAULT 0 CHECK (rejected >= 0),
  PRIMARY KEY (workspace_id, day)
);

-- What happened to workspaces, without saying anything about the people in them.
CREATE TABLE platform_event (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  kind         text NOT NULL,
  workspace_id uuid,
  detail       jsonb NOT NULL DEFAULT '{}'
);

-- What remains of a workspace that was wiped: that it was, when, and what was
-- destroyed. No name, no slug, no people.
CREATE TABLE wipe_receipt (
  workspace_id  uuid PRIMARY KEY,
  requested_at  timestamptz NOT NULL,
  completed_at  timestamptz NOT NULL DEFAULT now(),
  manifest      jsonb NOT NULL,
  digest        text NOT NULL
);

CREATE FUNCTION forbid_change() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ALIMENTATION_IMMUTABLE: % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER platform_event_append_only BEFORE UPDATE OR DELETE ON platform_event
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER wipe_receipt_append_only BEFORE UPDATE OR DELETE ON wipe_receipt
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- No function is executable by everyone.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

-- Privileges for the application role.
DO $$
DECLARE
  app text := current_setting('alimentation.app_role');
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON account, workspace, membership, invite, usage_daily, retired_database TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON platform_event, wipe_receipt TO %I', app);
END $$;

-- who may make a kitchen on a shared instance.
--
-- On an instance whose signup is by invitation (SIGNUP=invite), only an email an operator has approved may make
-- a kitchen. Anyone else who is signed in may ask for a place, which writes a row here with their own verified
-- email; an operator approves it, or approves an email in advance, before anyone has asked.
--
--   * One row per email, whichever way it came: `requested_at` is when the person asked (null for an email
--     approved in advance and not yet asked for), `approved_at` when an operator said yes (null while waiting).
--     A row is always one or the other.
--   * An approval is not used up. It lets the email make kitchens up to the instance's limit for one account
--     (MAX_WORKSPACES_PER_ACCOUNT), so there is nothing to mark when a kitchen is made.
--   * The email is the sign-in email in lower case, like account.email, and is not a foreign key to it: an
--     approval may be given to someone who has not yet signed in.
--   * `approved_by` is the operator's account, and goes empty if that account is removed.
--   * Nothing here names anything but an email, and nothing about a kitchen. It is not in the platform events.

CREATE TABLE signup_request (
  email        text PRIMARY KEY CHECK (email = lower(email) AND position('@' IN email) > 1 AND length(email) <= 254),
  requested_at timestamptz,
  approved_at  timestamptz,
  approved_by  uuid REFERENCES account (id) ON DELETE SET NULL,
  CHECK (requested_at IS NOT NULL OR approved_at IS NOT NULL),
  CHECK (approved_by IS NULL OR approved_at IS NOT NULL)
);
CREATE INDEX signup_request_waiting ON signup_request (requested_at) WHERE approved_at IS NULL;

DO $$
DECLARE
  app text := current_setting('alimentation.app_role');
BEGIN
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON signup_request TO %I', app);
END $$;


-- Handing older months over (see the retention design). Nothing here names a person or holds a byte of the
-- months themselves: the platform keeps no copy, only what is needed to check the admin held one.
--
--   * An offer is made when the admin downloads the months, and is single use. OFFERED when downloaded,
--     CONFIRMED when the saved file was uploaded back and is the very file offered, PURGING while the
--     months are being removed, DONE once they are, EXPIRED when it ran out or was withdrawn.
--   * At most one offer per kitchen is live (OFFERED, CONFIRMED or PURGING) at a time.
--   * `counts` and `slice_hash` are what the workspace database must still hold for the cut to go through.
--   * The receipt stays when the kitchen is wiped, like a wipe receipt, and names no one.

CREATE TABLE archive_offer (
  id             uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id   uuid NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  through_month  date NOT NULL CHECK (extract(day FROM through_month) = 1),
  keep_months    integer NOT NULL CHECK (keep_months BETWEEN 13 AND 60),
  state          text NOT NULL DEFAULT 'OFFERED'
                   CHECK (state IN ('OFFERED', 'CONFIRMED', 'PURGING', 'DONE', 'EXPIRED')),
  bundle_digest  char(64) NOT NULL,
  slice_hash     char(64) NOT NULL,
  prior_digest   char(64),
  counts         jsonb NOT NULL,
  offered_by     uuid REFERENCES account (id) ON DELETE SET NULL,
  offered_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  confirmed_by   uuid REFERENCES account (id) ON DELETE SET NULL,
  confirmed_at   timestamptz,
  state_since    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX archive_offer_one_live ON archive_offer (workspace_id)
  WHERE state IN ('OFFERED', 'CONFIRMED', 'PURGING');
CREATE INDEX archive_offer_by_workspace ON archive_offer (workspace_id, offered_at);

CREATE TABLE archive_receipt (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  workspace_id  uuid NOT NULL,
  through_month date NOT NULL,
  bundle_digest char(64) NOT NULL,
  counts        jsonb NOT NULL,
  done_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, through_month)
);
CREATE TRIGGER archive_receipt_append_only BEFORE UPDATE OR DELETE ON archive_receipt
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------------------------------------------------------------------------
-- Organisations. A head office over several kitchens, so one place can see how its kitchens are doing. Deliberately
-- narrow: a head-office member is let see each kitchen's totals for the month (how many people, how many meals, what
-- was billed, paid and is owed, what waits to be confirmed) and nothing that names anyone. They are not made a member
-- of a kitchen, and the kitchen's own people, ledgers and notes stay where they were. A kitchen shares its totals
-- with at most one organisation, and only because someone who is its admin said so. Either side can end it.

CREATE TABLE organisation (
  id         uuid PRIMARY KEY DEFAULT uuidv7(),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  created_by uuid REFERENCES account (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Who may see the organisation's totals. There is no other role.
CREATE TABLE organisation_member (
  organisation_id uuid NOT NULL REFERENCES organisation (id) ON DELETE CASCADE,
  account_id      uuid NOT NULL REFERENCES account (id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, account_id)
);
CREATE INDEX organisation_member_account ON organisation_member (account_id);

CREATE TABLE organisation_kitchen (
  workspace_id    uuid PRIMARY KEY REFERENCES workspace (id) ON DELETE CASCADE,
  organisation_id uuid NOT NULL REFERENCES organisation (id) ON DELETE CASCADE,
  added_by        uuid REFERENCES account (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organisation_kitchen_organisation ON organisation_kitchen (organisation_id);

-- ---------------------------------------------------------------------------
-- Keys for AI agents, and apps connected through OAuth.
--
-- A person makes a key for an agent to use in one kitchen, as one of the roles they hold there, with some of
-- three scopes: read, log (add and withdraw entries) and claims (say a payment was made). It acts as that
-- person in that role and no further: what the kitchen's rules and its database refuse a person, they refuse
-- the agent. Only a hash of the token is kept, so a key shown once cannot be shown again. A key ends when it
-- is revoked, when it expires, or when its person is no longer in that role in that kitchen.

CREATE TABLE agent_key (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  account_id   uuid NOT NULL REFERENCES account (id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('admin', 'supplier', 'consumer')),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  scopes       text[] NOT NULL CHECK (scopes <@ ARRAY['read', 'log', 'claims'] AND 'read' = ANY (scopes)),
  token_hash   bytea NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX agent_key_person ON agent_key (account_id, workspace_id);
CREATE INDEX agent_key_workspace ON agent_key (workspace_id);

-- The other way to connect an agent: an app that speaks the MCP authorization spec (OAuth 2.1) is sent to the
-- person, who chooses a kitchen, a role they hold there and the permissions to give. The grant acts as that
-- person in that role, for what was given and no further. Nothing secret is kept: a code or a token is stored only
-- as its SHA-256 hash.

-- An app that registered itself (RFC 7591), or one that a person let in whose client_id is the address of a
-- document that describes it (`metadata_url`; Client ID Metadata Documents). Public clients only. What it calls
-- itself is its own say-so. A registration nobody has used expires: `expires_at` is cleared when a person first
-- lets the app in; one made from a document is kept only when a person lets the app in, so it has none.
CREATE TABLE oauth_client (
  id            uuid PRIMARY KEY DEFAULT uuidv7(),
  metadata_url  text UNIQUE,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  redirect_uris text[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 10),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz
);

-- What a person gave an app: one account, one kitchen, one role, one app, and the permissions ticked. `resource`
-- is the audience its tokens are bound to.
CREATE TABLE oauth_grant (
  id           uuid PRIMARY KEY DEFAULT uuidv7(),
  client_id    uuid NOT NULL REFERENCES oauth_client (id) ON DELETE CASCADE,
  account_id   uuid NOT NULL REFERENCES account (id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('admin', 'supplier', 'consumer')),
  permissions  text[] NOT NULL CHECK ('read' = ANY (permissions)),
  resource     text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX oauth_grant_person ON oauth_grant (account_id, workspace_id);
CREATE INDEX oauth_grant_workspace ON oauth_grant (workspace_id);
CREATE INDEX oauth_grant_client ON oauth_grant (client_id);

-- A code, from the person's yes to the app's exchange of it. It carries what the grant will be, and the grant is
-- made only when it is exchanged. Used once: a second use revokes the grant the first one made.
CREATE TABLE oauth_code (
  code_hash      bytea PRIMARY KEY,
  client_id      uuid NOT NULL REFERENCES oauth_client (id) ON DELETE CASCADE,
  account_id     uuid NOT NULL REFERENCES account (id) ON DELETE CASCADE,
  workspace_id   uuid NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
  role           text NOT NULL CHECK (role IN ('admin', 'supplier', 'consumer')),
  permissions    text[] NOT NULL CHECK ('read' = ANY (permissions)),
  resource       text NOT NULL,
  redirect_uri   text NOT NULL,
  code_challenge text NOT NULL,
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz,
  grant_id       uuid REFERENCES oauth_grant (id) ON DELETE CASCADE
);

-- An access token (about an hour) or a refresh token (rotated at every use: a used one that comes again revokes
-- the whole grant).
CREATE TABLE oauth_token (
  token_hash bytea PRIMARY KEY,
  grant_id   uuid NOT NULL REFERENCES oauth_grant (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('access', 'refresh')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);
CREATE INDEX oauth_token_grant ON oauth_token (grant_id);

DO $$
DECLARE
  app text := current_setting('alimentation.app_role');
BEGIN
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON archive_offer TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON archive_receipt TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON organisation, organisation_member, organisation_kitchen TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON agent_key, oauth_client, oauth_grant, oauth_code, oauth_token TO %I', app);
END $$;
