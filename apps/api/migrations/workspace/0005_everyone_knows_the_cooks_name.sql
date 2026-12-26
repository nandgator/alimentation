-- Everyone knows who the cook is.
--
-- A member pays the cook and waits for the cook to confirm it, so the app says "waiting for Namrata". But a
-- member may read only their own row of person, so the app had no name to say and fell back on "the cook".
--
--   * This function gives the names of the people who are cooks now, and nothing else about them or anyone:
--     no contact, code, diet or dates. A definer, because the caller may not read those rows.
--   * The names leave as they are kept, ciphertext, with the row's id that the ciphertext is bound to; the
--     application opens them as it opens every name, and passes on the name alone.
--   * A cook who is switched off, or no longer holds the role, is not named.

CREATE FUNCTION cook_names() RETURNS TABLE (id uuid, name_enc enc_blob)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT p.id, p.name_enc FROM person p
      JOIN person_role r ON r.person_id = p.id AND r.role = 'supplier' AND r.ended_at IS NULL
     WHERE p.status = 'ACTIVE'
     ORDER BY p.created_at
  $$;

-- As in the first migration: nothing is executable unless it is granted on purpose.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

DO $$
DECLARE
  app text := (SELECT value FROM meta WHERE key = 'app_role');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION cook_names() TO %I', app);
END $$;
