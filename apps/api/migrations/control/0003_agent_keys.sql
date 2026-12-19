-- Control database, version 3: keys for AI agents, and apps connected through OAuth.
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
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON agent_key, oauth_client, oauth_grant, oauth_code, oauth_token TO %I', app);
END $$;
