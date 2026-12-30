DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT schemaname, tablename, policyname FROM pg_policies
    WHERE schemaname IN ('public','storage') AND roles = '{public}'
      AND (coalesce(qual,'') LIKE '%has_role(%' OR coalesce(with_check,'') LIKE '%has_role(%'
           OR coalesce(qual,'') LIKE '%has_any_role(%' OR coalesce(with_check,'') LIKE '%has_any_role(%')
  LOOP
    EXECUTE format('ALTER POLICY %I ON %I.%I TO authenticated', r.policyname, r.schemaname, r.tablename);
  END LOOP;
END $$;