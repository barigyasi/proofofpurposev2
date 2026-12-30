DROP POLICY IF EXISTS comments_public ON public.bulletin_comments;

CREATE POLICY comments_select_members ON public.bulletin_comments
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) IS NOT NULL);

REVOKE SELECT ON public.bulletin_comments FROM anon;