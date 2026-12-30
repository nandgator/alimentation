-- A link to join an organisation's head office. Whoever opens it, signed in, chooses to join: nobody is put in a head
-- office without agreeing, and nobody learns from one whether an email has an account here. At most one link is out
-- for an organisation: making another takes its place, and it goes when it is used. Only a hash of the token is kept.
CREATE TABLE organisation_invite (
  organisation_id uuid PRIMARY KEY REFERENCES organisation (id) ON DELETE CASCADE,
  token_hash      bytea NOT NULL UNIQUE,
  expires_at      timestamptz NOT NULL,
  created_by      uuid REFERENCES account (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
  app text := current_setting('alimentation.app_role');
BEGIN
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON organisation_invite TO %I', app);
END $$;
