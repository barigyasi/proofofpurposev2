DROP POLICY IF EXISTS admin_role_revocations_admin_select ON public.admin_role_revocations;
CREATE POLICY admin_role_revocations_admin_select ON public.admin_role_revocations
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));