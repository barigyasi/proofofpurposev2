-- ============ Votes ============
CREATE OR REPLACE FUNCTION public.tg_draft_votes_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  IF NEW.draft_id IS DISTINCT FROM OLD.draft_id
     OR NEW.voter_id IS DISTINCT FROM OLD.voter_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'forbidden: a vote cannot be moved to another proposal or voter';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tg_draft_votes_protect_cols() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS draft_votes_protect_cols ON public.bounty_draft_votes;
CREATE TRIGGER draft_votes_protect_cols BEFORE UPDATE ON public.bounty_draft_votes
  FOR EACH ROW EXECUTE FUNCTION public.tg_draft_votes_protect_cols();

CREATE OR REPLACE FUNCTION public.tg_recount_draft_votes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  did uuid;
BEGIN
  FOR did IN
    SELECT DISTINCT x FROM unnest(ARRAY[
      CASE WHEN TG_OP <> 'DELETE' THEN NEW.draft_id END,
      CASE WHEN TG_OP <> 'INSERT' THEN OLD.draft_id END
    ]) AS x WHERE x IS NOT NULL
  LOOP
    UPDATE public.bounty_drafts d SET
      yes_count     = (SELECT count(*) FROM public.bounty_draft_votes v WHERE v.draft_id = did AND v.choice = 'yes'),
      no_count      = (SELECT count(*) FROM public.bounty_draft_votes v WHERE v.draft_id = did AND v.choice = 'no'),
      abstain_count = (SELECT count(*) FROM public.bounty_draft_votes v WHERE v.draft_id = did AND v.choice = 'abstain'),
      updated_at    = now()
    WHERE d.id = did;
  END LOOP;
  RETURN NULL;
END $$;

DROP POLICY IF EXISTS draft_votes_self_update ON public.bounty_draft_votes;
CREATE POLICY draft_votes_self_update ON public.bounty_draft_votes
  FOR UPDATE TO authenticated
  USING (auth.uid() = voter_id)
  WITH CHECK (
    auth.uid() = voter_id
    AND (
      public.has_role(auth.uid(), 'admin'::public.app_role)
      OR (
        public.has_any_role(auth.uid(), ARRAY['donor'::public.app_role, 'catalyst'::public.app_role])
        AND voter_wallet IS NOT NULL
        AND public.is_my_wallet(voter_wallet)
        AND public.has_active_membership(voter_wallet)
      )
    )
    AND EXISTS (
      SELECT 1 FROM public.bounty_drafts d
      WHERE d.id = bounty_draft_votes.draft_id AND d.status = 'pending_vote' AND d.vote_closes_at > now()
    )
  );

-- ============ Membership checks: own wallet only ============
CREATE OR REPLACE FUNCTION public.has_active_membership(_wallet text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT (public.is_privileged() OR public.is_my_wallet(_wallet)) AND EXISTS (
    SELECT 1
    FROM public.membership_mints m
    WHERE lower(m.donor_wallet) = lower(_wallet)
      AND m.status = 'minted'
      AND m.month_key = (EXTRACT(YEAR FROM now())::int * 100 + EXTRACT(MONTH FROM now())::int)
  )
$$;

-- ============ Public totals ============
CREATE OR REPLACE FUNCTION public.public_role_count(_role public.app_role)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN _role = 'champion'::public.app_role OR public.is_privileged()
      THEN (SELECT count(*)::bigint FROM public.user_roles WHERE role = _role)
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION public.public_bounty_outcomes(_on_chain_ids bigint[])
RETURNS TABLE(on_chain_bounty_id bigint, signup_count bigint, purpose_minted numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT i.id,
    (SELECT count(*) FROM public.bounty_signups s WHERE s.on_chain_bounty_id = i.id),
    (SELECT coalesce(sum(r.purpose_amount), 0) FROM public.bounty_rewards r WHERE r.on_chain_bounty_id = i.id)
  FROM unnest(_on_chain_ids[1:200]) AS i(id)
  WHERE EXISTS (
      SELECT 1 FROM public.bounty_drafts d
      WHERE d.on_chain_bounty_id = i.id AND d.status IN ('passed', 'executed'))
     OR EXISTS (
      SELECT 1 FROM public.bounties b
      WHERE b.on_chain_id = i.id AND b.status IN ('open', 'running', 'completed', 'cancelled', 'expired'))
$$;
REVOKE ALL ON FUNCTION public.public_bounty_outcomes(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_bounty_outcomes(bigint[]) TO anon, authenticated, service_role;

-- ============ Stories ============
CREATE OR REPLACE FUNCTION public.tg_blog_posts_clear_review_note()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF NEW.status = 'published' THEN NEW.review_note := NULL; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tg_blog_posts_clear_review_note() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS blog_posts_z_clear_review_note ON public.blog_posts;
CREATE TRIGGER blog_posts_z_clear_review_note BEFORE INSERT OR UPDATE ON public.blog_posts
  FOR EACH ROW EXECUTE FUNCTION public.tg_blog_posts_clear_review_note();

UPDATE public.blog_posts SET review_note = NULL WHERE status = 'published' AND review_note IS NOT NULL;

CREATE OR REPLACE FUNCTION public.tg_blog_post_views_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  NEW.viewed_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tg_blog_post_views_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS blog_post_views_guard ON public.blog_post_views;
CREATE TRIGGER blog_post_views_guard BEFORE INSERT ON public.blog_post_views
  FOR EACH ROW EXECUTE FUNCTION public.tg_blog_post_views_guard();

DROP POLICY IF EXISTS blog_post_views_insert ON public.blog_post_views;
CREATE POLICY blog_post_views_insert ON public.blog_post_views
  FOR INSERT TO authenticated
  WITH CHECK (
    viewer_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.blog_posts b WHERE b.id = blog_post_views.post_id)
  );

DROP POLICY IF EXISTS "blog_covers_owner_delete" ON storage.objects;
CREATE POLICY "blog_covers_owner_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'blog-covers'
    AND (
      public.has_role(auth.uid(), 'admin'::public.app_role)
      OR (
        (auth.uid())::text = (storage.foldername(name))[1]
        AND NOT EXISTS (
          SELECT 1 FROM public.blog_posts b
          WHERE b.author_id = auth.uid()
            AND b.status NOT IN ('draft', 'pending', 'rejected')
            AND b.cover_url IS NOT NULL
            AND position(objects.name in b.cover_url) > 0
        )
      )
    )
  );

DROP POLICY IF EXISTS "blog_covers_owner_update" ON storage.objects;
CREATE POLICY "blog_covers_owner_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'blog-covers'
    AND (
      public.has_role(auth.uid(), 'admin'::public.app_role)
      OR (
        (auth.uid())::text = (storage.foldername(name))[1]
        AND NOT EXISTS (
          SELECT 1 FROM public.blog_posts b
          WHERE b.author_id = auth.uid()
            AND b.status NOT IN ('draft', 'pending', 'rejected')
            AND b.cover_url IS NOT NULL
            AND position(objects.name in b.cover_url) > 0
        )
      )
    )
  )
  WITH CHECK (
    bucket_id = 'blog-covers'
    AND (
      public.has_role(auth.uid(), 'admin'::public.app_role)
      OR (auth.uid())::text = (storage.foldername(name))[1]
    )
  );

-- ============ Bulletin comments ============
DROP TRIGGER IF EXISTS bulletin_comments_protect_cols ON public.bulletin_comments;
CREATE TRIGGER bulletin_comments_protect_cols BEFORE INSERT OR UPDATE ON public.bulletin_comments
  FOR EACH ROW EXECUTE FUNCTION public.tg_bulletin_posts_protect_cols();

-- ============ Applications: own wallet, signed in ============
DROP POLICY IF EXISTS applicants_insert_anyone ON public.pending_applicants;
CREATE POLICY applicants_insert_own_wallet ON public.pending_applicants
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_my_wallet(wallet_address)
    AND char_length(COALESCE(email, '')) >= 5 AND char_length(COALESCE(email, '')) <= 320
    AND email LIKE '%@%.%'
    AND char_length(COALESCE(name, '')) >= 1 AND char_length(COALESCE(name, '')) <= 200
    AND char_length(COALESCE(phone, '')) <= 32
    AND char_length(COALESCE(notes, '')) <= 2000
  );
REVOKE INSERT ON public.pending_applicants FROM anon;

-- ============ Bounty sign-ups: open bounties only ============
CREATE OR REPLACE FUNCTION public.tg_bounty_signups_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  b_status text;
  b_on_chain bigint;
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  SELECT b.status, b.on_chain_id INTO b_status, b_on_chain
    FROM public.bounties b WHERE b.id = NEW.bounty_id;
  IF NOT FOUND OR b_status <> 'open' THEN
    RAISE EXCEPTION 'This bounty is not open for sign-ups';
  END IF;
  NEW.on_chain_bounty_id := b_on_chain;
  NEW.status := 'pending'; NEW.added_tx_hash := NULL; NEW.added_at := NULL; NEW.added_by := NULL;
  NEW.checked_in_at := NULL; NEW.created_at := now(); NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ============ Removed admins stay removed ============
CREATE TABLE public.admin_role_revocations (
  user_id uuid PRIMARY KEY,
  wallet_address text,
  revoked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_role_revocations_wallet_idx ON public.admin_role_revocations (wallet_address);
GRANT SELECT ON public.admin_role_revocations TO authenticated;
GRANT ALL ON public.admin_role_revocations TO service_role;
ALTER TABLE public.admin_role_revocations ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_role_revocations_admin_select ON public.admin_role_revocations
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE OR REPLACE FUNCTION public.tg_user_roles_track_admin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  w text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'admin' THEN
      SELECT lower(p.wallet_address) INTO w FROM public.profiles p WHERE p.id = OLD.user_id;
      INSERT INTO public.admin_role_revocations (user_id, wallet_address)
      VALUES (OLD.user_id, w)
      ON CONFLICT (user_id) DO UPDATE
        SET revoked_at = now(),
            wallet_address = COALESCE(EXCLUDED.wallet_address, public.admin_role_revocations.wallet_address);
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.role = 'admin' THEN
    SELECT lower(p.wallet_address) INTO w FROM public.profiles p WHERE p.id = NEW.user_id;
    DELETE FROM public.admin_role_revocations r
      WHERE r.user_id = NEW.user_id OR (w IS NOT NULL AND r.wallet_address = w);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tg_user_roles_track_admin() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER user_roles_track_admin AFTER INSERT OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.tg_user_roles_track_admin();

-- ============ Admin alert emails: database-only key ============
CREATE TABLE public.internal_secrets (
  name text PRIMARY KEY,
  value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.internal_secrets FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.internal_secrets TO service_role;
ALTER TABLE public.internal_secrets ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.internal_secrets IS 'Backend-only keys. No client access: RLS on, no policies, no grants to anon/authenticated.';

INSERT INTO public.internal_secrets (name, value)
VALUES ('admin_notify', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

CREATE OR REPLACE FUNCTION public.tg_notify_new_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://szlnvjzluzplpvzigboo.supabase.co/functions/v1/admin-notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-internal-secret', (SELECT s.value FROM public.internal_secrets s WHERE s.name = 'admin_notify')
    ),
    body := jsonb_build_object(
      'kind', 'profile',
      'record', jsonb_build_object(
        'wallet_address', NEW.wallet_address,
        'display_name', NEW.display_name,
        'username', NEW.username,
        'email', NEW.email,
        'created_at', NEW.created_at
      )
    )
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.tg_notify_new_waitlist()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://szlnvjzluzplpvzigboo.supabase.co/functions/v1/admin-notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-internal-secret', (SELECT s.value FROM public.internal_secrets s WHERE s.name = 'admin_notify')
    ),
    body := jsonb_build_object(
      'kind', 'waitlist',
      'record', jsonb_build_object(
        'name', NEW.name,
        'city', NEW.city,
        'email', NEW.email,
        'created_at', NEW.created_at
      )
    )
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END $$;