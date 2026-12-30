-- ============ helpers ============
CREATE OR REPLACE FUNCTION public.is_backend()
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT auth.uid() IS NULL
     AND coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role'
$$;
REVOKE EXECUTE ON FUNCTION public.is_backend() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
    AND (_user_id = auth.uid() OR public.is_backend()
         OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'admin')),
    false)
$$;

CREATE OR REPLACE FUNCTION public.has_any_role(_user_id uuid, _roles app_role[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = ANY(_roles))
    AND (_user_id = auth.uid() OR public.is_backend()
         OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'admin')),
    false)
$$;

CREATE OR REPLACE FUNCTION public.is_privileged()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_backend()
      OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'admin')
$$;
REVOKE EXECUTE ON FUNCTION public.is_privileged() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_my_wallet(_wallet text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p
                 WHERE p.id = auth.uid() AND lower(p.wallet_address) = lower(_wallet))
$$;
REVOKE EXECUTE ON FUNCTION public.is_my_wallet(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_my_wallet(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_member(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user_id IS NOT NULL AND _user_id = auth.uid() AND (
    EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id)
    OR EXISTS (SELECT 1 FROM public.profiles p
               WHERE p.id = _user_id AND public.has_active_membership(p.wallet_address)))
$$;
REVOKE EXECUTE ON FUNCTION public.is_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_member(uuid) TO authenticated, service_role;

-- ============ public totals (replace direct reads of private rows) ============
CREATE OR REPLACE FUNCTION public.public_donation_stats()
RETURNS TABLE(total_usdc numeric, donor_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(amount_usdc), 0), count(DISTINCT lower(donor_wallet))
  FROM public.donations WHERE status = 'confirmed'
$$;
GRANT EXECUTE ON FUNCTION public.public_donation_stats() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.public_bounty_outcomes(_on_chain_ids bigint[])
RETURNS TABLE(on_chain_bounty_id bigint, signup_count bigint, purpose_minted numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id,
    (SELECT count(*) FROM public.bounty_signups s WHERE s.on_chain_bounty_id = i.id),
    (SELECT coalesce(sum(r.purpose_amount), 0) FROM public.bounty_rewards r WHERE r.on_chain_bounty_id = i.id)
  FROM unnest(_on_chain_ids[1:200]) AS i(id)
$$;
GRANT EXECUTE ON FUNCTION public.public_bounty_outcomes(bigint[]) TO anon, authenticated, service_role;

-- ============ read rules ============
DROP POLICY IF EXISTS donations_public ON public.donations;
CREATE POLICY donations_select_own ON public.donations FOR SELECT TO authenticated
  USING ((SELECT public.is_my_wallet(donor_wallet)));
REVOKE SELECT ON public.donations FROM anon;

DROP POLICY IF EXISTS membership_mints_public ON public.membership_mints;
CREATE POLICY membership_mints_select_own ON public.membership_mints FOR SELECT TO authenticated
  USING (public.is_my_wallet(donor_wallet));
REVOKE SELECT ON public.membership_mints FROM anon;

DROP POLICY IF EXISTS redemptions_public ON public.vendor_redemptions;
CREATE POLICY redemptions_select_own ON public.vendor_redemptions FOR SELECT TO authenticated
  USING (public.is_my_wallet(vendor_wallet) OR public.is_my_wallet(champion_wallet));
REVOKE SELECT ON public.vendor_redemptions FROM anon;

DROP POLICY IF EXISTS refund_pool_ledger_public ON public.refund_pool_ledger;
REVOKE SELECT ON public.refund_pool_ledger FROM anon;

DROP POLICY IF EXISTS vendor_refund_config_public ON public.vendor_refund_config;
CREATE POLICY vendor_refund_config_select_own ON public.vendor_refund_config FOR SELECT TO authenticated
  USING (public.is_my_wallet(vendor_wallet));
REVOKE SELECT ON public.vendor_refund_config FROM anon;

DROP POLICY IF EXISTS proposals_public ON public.proposals;
REVOKE SELECT ON public.proposals FROM anon;

DROP POLICY IF EXISTS votes_public ON public.votes;
DROP POLICY IF EXISTS votes_insert_own ON public.votes;
CREATE POLICY votes_admin_all ON public.votes FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::app_role)));
REVOKE SELECT, INSERT ON public.votes FROM anon;

DROP POLICY IF EXISTS posts_public ON public.bulletin_posts;
CREATE POLICY posts_select_members ON public.bulletin_posts FOR SELECT TO authenticated
  USING ((SELECT public.is_member((SELECT auth.uid()))));
REVOKE SELECT ON public.bulletin_posts FROM anon;

DROP POLICY IF EXISTS comments_select_members ON public.bulletin_comments;
CREATE POLICY comments_select_members ON public.bulletin_comments FOR SELECT TO authenticated
  USING ((SELECT public.is_member((SELECT auth.uid()))));

DROP POLICY IF EXISTS bounty_signups_public ON public.bounty_signups;
CREATE POLICY bounty_signups_select_own ON public.bounty_signups FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS bounty_signups_insert_own ON public.bounty_signups;
CREATE POLICY bounty_signups_insert_own ON public.bounty_signups FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.is_my_wallet(wallet_address));
REVOKE SELECT ON public.bounty_signups FROM anon;

DROP POLICY IF EXISTS rewards_public ON public.bounty_rewards;
CREATE POLICY rewards_select_own ON public.bounty_rewards FOR SELECT TO authenticated
  USING (public.is_my_wallet(participant_wallet));
REVOKE SELECT ON public.bounty_rewards FROM anon;

DROP POLICY IF EXISTS draft_votes_public_select ON public.bounty_draft_votes;
CREATE POLICY draft_votes_select_own ON public.bounty_draft_votes FOR SELECT TO authenticated
  USING (voter_id = (SELECT auth.uid()));
REVOKE SELECT ON public.bounty_draft_votes FROM anon;

DROP POLICY IF EXISTS draft_votes_self_update ON public.bounty_draft_votes;
CREATE POLICY draft_votes_self_update ON public.bounty_draft_votes FOR UPDATE TO authenticated
  USING (auth.uid() = voter_id)
  WITH CHECK (
    auth.uid() = voter_id
    AND (public.has_role(auth.uid(), 'admin'::app_role)
         OR (voter_wallet IS NOT NULL AND public.is_my_wallet(voter_wallet)
             AND public.has_active_membership(voter_wallet)))
    AND EXISTS (SELECT 1 FROM public.bounty_drafts d
                WHERE d.id = bounty_draft_votes.draft_id
                  AND d.status = 'pending_vote' AND d.vote_closes_at > now()));

DROP POLICY IF EXISTS bounty_drafts_public ON public.bounty_drafts;
CREATE POLICY bounty_drafts_select_published ON public.bounty_drafts FOR SELECT TO anon, authenticated
  USING (status = ANY (ARRAY['pending_vote','passed','executed','defeated','rejected'])
         OR proposer_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS bounty_drafts_insert_own ON public.bounty_drafts;
CREATE POLICY bounty_drafts_insert_own ON public.bounty_drafts FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = proposer_id
    AND public.has_any_role(auth.uid(), ARRAY['catalyst'::app_role, 'admin'::app_role])
    AND (catalyst_id IS NULL OR EXISTS (
      SELECT 1 FROM public.catalyst_orgs o WHERE o.id = bounty_drafts.catalyst_id AND o.user_id = auth.uid())));

DROP POLICY IF EXISTS bounties_public ON public.bounties;
CREATE POLICY bounties_select_published ON public.bounties FOR SELECT TO anon, authenticated
  USING (status = ANY (ARRAY['open','running','completed','cancelled','expired']));

DROP POLICY IF EXISTS catalyst_orgs_public_approved ON public.catalyst_orgs;
CREATE POLICY catalyst_orgs_public_approved ON public.catalyst_orgs FOR SELECT TO anon
  USING (approved = true);

DROP POLICY IF EXISTS receipt_email_log_champion_select ON public.receipt_email_log;
CREATE POLICY receipt_email_log_champion_select ON public.receipt_email_log FOR SELECT TO authenticated
  USING (recipient_kind = 'champion' AND EXISTS (
    SELECT 1 FROM public.vendor_charges vc
    WHERE vc.id = receipt_email_log.charge_id AND public.is_my_wallet(vc.champion_wallet)));
DROP POLICY IF EXISTS receipt_email_log_vendor_select ON public.receipt_email_log;
CREATE POLICY receipt_email_log_vendor_select ON public.receipt_email_log FOR SELECT TO authenticated
  USING (recipient_kind = 'vendor' AND EXISTS (
    SELECT 1 FROM public.vendor_charges vc
    WHERE vc.id = receipt_email_log.charge_id AND public.is_my_wallet(vc.vendor_wallet)));

-- profiles are created by the verified sign-in step only
DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;

-- ============ system-controlled fields ============
CREATE OR REPLACE FUNCTION public.tg_profiles_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_backend() THEN RETURN NEW; END IF;
  IF NEW.wallet_address IS DISTINCT FROM OLD.wallet_address
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'forbidden: wallet address can only be set by verified sign-in';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS profiles_protect_cols ON public.profiles;
CREATE TRIGGER profiles_protect_cols BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_profiles_protect_cols();

CREATE OR REPLACE FUNCTION public.tg_champion_apps_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending'; NEW.reviewed_at := NULL; NEW.reviewed_by := NULL;
    NEW.created_at := now(); NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.wallet_address IS DISTINCT FROM OLD.wallet_address OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'forbidden: only admins may change review fields on champion applications';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS champion_apps_protect_cols ON public.champion_applications;
CREATE TRIGGER champion_apps_protect_cols BEFORE INSERT OR UPDATE ON public.champion_applications
  FOR EACH ROW EXECUTE FUNCTION public.tg_champion_apps_protect_cols();

CREATE OR REPLACE FUNCTION public.tg_catalyst_orgs_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.approved := false; NEW.approved_at := NULL; NEW.approved_by := NULL;
    NEW.created_at := now(); NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF NEW.approved IS DISTINCT FROM OLD.approved OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.wallet_address IS DISTINCT FROM OLD.wallet_address OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'forbidden: only admins may change approval fields on organisations';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS catalyst_orgs_protect_cols ON public.catalyst_orgs;
CREATE TRIGGER catalyst_orgs_protect_cols BEFORE INSERT OR UPDATE ON public.catalyst_orgs
  FOR EACH ROW EXECUTE FUNCTION public.tg_catalyst_orgs_protect_cols();

CREATE OR REPLACE FUNCTION public.tg_vendors_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.approved := false; NEW.approved_tx_hash := NULL;
    NEW.created_at := now(); NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF NEW.approved IS DISTINCT FROM OLD.approved OR NEW.approved_tx_hash IS DISTINCT FROM OLD.approved_tx_hash
     OR NEW.wallet_address IS DISTINCT FROM OLD.wallet_address OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'forbidden: only admins may change approval fields on vendors';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vendors_protect_cols ON public.vendors;
CREATE TRIGGER vendors_protect_cols BEFORE INSERT OR UPDATE ON public.vendors
  FOR EACH ROW EXECUTE FUNCTION public.tg_vendors_protect_cols();

CREATE OR REPLACE FUNCTION public.tg_pending_applicants_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  NEW.status := 'pending'; NEW.reviewed_by := NULL; NEW.reviewed_at := NULL; NEW.created_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pending_applicants_guard ON public.pending_applicants;
CREATE TRIGGER pending_applicants_guard BEFORE INSERT ON public.pending_applicants
  FOR EACH ROW EXECUTE FUNCTION public.tg_pending_applicants_guard();

CREATE OR REPLACE FUNCTION public.tg_force_created_at()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS waitlist_force_created_at ON public.waitlist_signups;
CREATE TRIGGER waitlist_force_created_at BEFORE INSERT ON public.waitlist_signups
  FOR EACH ROW EXECUTE FUNCTION public.tg_force_created_at();

CREATE OR REPLACE FUNCTION public.tg_bulletin_posts_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN NEW.created_at := now(); RETURN NEW; END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.author_id IS DISTINCT FROM OLD.author_id THEN
    RAISE EXCEPTION 'forbidden: post date and author cannot be changed';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS bulletin_posts_protect_cols ON public.bulletin_posts;
CREATE TRIGGER bulletin_posts_protect_cols BEFORE INSERT OR UPDATE ON public.bulletin_posts
  FOR EACH ROW EXECUTE FUNCTION public.tg_bulletin_posts_protect_cols();

CREATE OR REPLACE FUNCTION public.tg_bounty_signups_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  NEW.status := 'pending'; NEW.added_tx_hash := NULL; NEW.added_at := NULL; NEW.added_by := NULL;
  NEW.checked_in_at := NULL; NEW.created_at := now(); NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS bounty_signups_guard ON public.bounty_signups;
CREATE TRIGGER bounty_signups_guard BEFORE INSERT ON public.bounty_signups
  FOR EACH ROW EXECUTE FUNCTION public.tg_bounty_signups_guard();

CREATE OR REPLACE FUNCTION public.tg_donations_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  IF NEW.tx_hash IS NULL OR NEW.tx_hash !~ '^0x[0-9a-fA-F]{64}$' THEN
    RAISE EXCEPTION 'invalid transaction hash';
  END IF;
  NEW.status := 'pending'; NEW.block_number := NULL; NEW.log_index := NULL; NEW.created_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS donations_guard ON public.donations;
CREATE TRIGGER donations_guard BEFORE INSERT ON public.donations
  FOR EACH ROW EXECUTE FUNCTION public.tg_donations_guard();

CREATE OR REPLACE FUNCTION public.tg_blog_posts_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_featured := false; NEW.published_at := NULL; NEW.review_note := NULL; NEW.scheduled_for := NULL;
    NEW.created_at := now(); NEW.updated_at := now();
    IF NEW.status NOT IN ('draft','pending') THEN NEW.status := 'draft'; END IF;
    RETURN NEW;
  END IF;

  IF NEW.is_featured  IS DISTINCT FROM OLD.is_featured
     OR NEW.published_at IS DISTINCT FROM OLD.published_at
     OR NEW.review_note  IS DISTINCT FROM OLD.review_note
     OR NEW.slug         IS DISTINCT FROM OLD.slug
     OR NEW.scheduled_for IS DISTINCT FROM OLD.scheduled_for
     OR NEW.author_id    IS DISTINCT FROM OLD.author_id
     OR NEW.created_at   IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'forbidden: only admins may modify governance fields on blog_posts';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'draft'    AND NEW.status IN ('draft','pending'))
      OR (OLD.status = 'pending'  AND NEW.status IN ('draft','pending'))
      OR (OLD.status = 'rejected' AND NEW.status IN ('draft','pending'))
    ) THEN
      RAISE EXCEPTION 'forbidden: only admins may publish, approve, reject, or archive posts';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.tg_bounty_drafts_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.status := CASE WHEN NEW.status = 'queued' THEN 'queued' ELSE 'pending_vote' END;
    NEW.vote_opens_at := now(); NEW.vote_closes_at := now() + interval '72 hours';
    NEW.yes_count := 0; NEW.no_count := 0; NEW.abstain_count := 0;
    NEW.dao_proposal_id := NULL; NEW.on_chain_bounty_id := NULL; NEW.on_chain_tx_hash := NULL;
    NEW.executed_at := NULL; NEW.executed_by := NULL;
    NEW.completed_participants := NULL; NEW.purpose_minted_snapshot := NULL;
    NEW.outcome_notes := NULL; NEW.snapshot_at := NULL;
    NEW.created_at := now(); NEW.updated_at := now();
    RETURN NEW;
  END IF;

  IF NEW.status                   IS DISTINCT FROM OLD.status
     OR NEW.yes_count             IS DISTINCT FROM OLD.yes_count
     OR NEW.no_count              IS DISTINCT FROM OLD.no_count
     OR NEW.abstain_count         IS DISTINCT FROM OLD.abstain_count
     OR NEW.dao_proposal_id       IS DISTINCT FROM OLD.dao_proposal_id
     OR NEW.on_chain_bounty_id    IS DISTINCT FROM OLD.on_chain_bounty_id
     OR NEW.on_chain_tx_hash      IS DISTINCT FROM OLD.on_chain_tx_hash
     OR NEW.executed_at           IS DISTINCT FROM OLD.executed_at
     OR NEW.executed_by           IS DISTINCT FROM OLD.executed_by
     OR NEW.completed_participants IS DISTINCT FROM OLD.completed_participants
     OR NEW.purpose_minted_snapshot IS DISTINCT FROM OLD.purpose_minted_snapshot
     OR NEW.snapshot_at           IS DISTINCT FROM OLD.snapshot_at
     OR NEW.vote_opens_at         IS DISTINCT FROM OLD.vote_opens_at
     OR NEW.vote_closes_at        IS DISTINCT FROM OLD.vote_closes_at
     OR NEW.proposer_id           IS DISTINCT FROM OLD.proposer_id
     OR NEW.catalyst_id           IS DISTINCT FROM OLD.catalyst_id
     OR NEW.created_at            IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'forbidden: only admins may modify governance fields on bounty_drafts';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS bounty_drafts_protect_cols ON public.bounty_drafts;
CREATE TRIGGER bounty_drafts_protect_cols BEFORE INSERT OR UPDATE ON public.bounty_drafts
  FOR EACH ROW EXECUTE FUNCTION public.tg_bounty_drafts_protect_cols();

CREATE OR REPLACE FUNCTION public.tg_vendor_charges_protect_cols()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  my_wallet text;
  is_champion boolean;
  is_vendor boolean;
  mutable text[] := ARRAY['status','champion_signature','updated_at'];
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending';
    NEW.vendor_user_id := auth.uid();
    NEW.champion_signature := NULL; NEW.settled_at := NULL; NEW.tx_hash := NULL;
    NEW.usdc_payout := NULL; NEW.error := NULL;
    NEW.locked_at := NULL; NEW.captured_at := NULL; NEW.refunded_at := NULL;
    NEW.cancelled_at := NULL; NEW.swept_at := NULL;
    NEW.lock_tx_hash := NULL; NEW.capture_tx_hash := NULL; NEW.cancel_tx_hash := NULL;
    NEW.refund_tx_hash := NULL; NEW.sweep_tx_hash := NULL;
    NEW.refund_source := NULL; NEW.refund_reason := NULL;
    NEW.receipt_token_id := NULL; NEW.receipt_tx_hash := NULL; NEW.receipt_minted_at := NULL;
    NEW.receipt_emailed_at := NULL; NEW.receipt_error := NULL;
    NEW.created_at := now(); NEW.updated_at := now();
    NEW.expires_at := now() + interval '5 minutes';
    NEW.auth_window_seconds := NULL; NEW.refund_window_seconds := NULL;
    SELECT c.auth_window_seconds, c.refund_window_seconds
      INTO NEW.auth_window_seconds, NEW.refund_window_seconds
      FROM public.vendor_refund_config c
      WHERE lower(c.vendor_wallet) = lower(NEW.vendor_wallet);
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - mutable) IS DISTINCT FROM (to_jsonb(OLD) - mutable) THEN
    RAISE EXCEPTION 'forbidden: only admins or backend may modify protected charge fields';
  END IF;

  SELECT lower(p.wallet_address) INTO my_wallet FROM public.profiles p WHERE p.id = auth.uid();
  is_champion := my_wallet IS NOT NULL AND my_wallet = lower(OLD.champion_wallet);
  is_vendor   := my_wallet IS NOT NULL AND my_wallet = lower(OLD.vendor_wallet);

  IF NEW.champion_signature IS DISTINCT FROM OLD.champion_signature
     AND NOT (is_champion AND OLD.status = 'pending') THEN
    RAISE EXCEPTION 'forbidden: only the champion may sign a pending charge';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'forbidden: this charge can no longer be changed';
    END IF;
    IF NEW.status = 'confirmed' THEN
      IF NOT is_champion OR NEW.champion_signature IS NULL OR OLD.expires_at <= now() THEN
        RAISE EXCEPTION 'forbidden: only the champion may confirm an unexpired charge';
      END IF;
    ELSIF NEW.status = 'rejected' THEN
      IF NOT is_champion THEN RAISE EXCEPTION 'forbidden: only the champion may reject a charge'; END IF;
    ELSIF NEW.status = 'expired' THEN
      IF NOT (is_vendor OR is_champion) THEN RAISE EXCEPTION 'forbidden'; END IF;
    ELSE
      RAISE EXCEPTION 'forbidden: payment status is set by the backend';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vendor_charges_protect_cols ON public.vendor_charges;
CREATE TRIGGER vendor_charges_protect_cols BEFORE INSERT OR UPDATE ON public.vendor_charges
  FOR EACH ROW EXECUTE FUNCTION public.tg_vendor_charges_protect_cols();

REVOKE EXECUTE ON FUNCTION
  public.tg_profiles_protect_cols(), public.tg_champion_apps_protect_cols(),
  public.tg_catalyst_orgs_protect_cols(), public.tg_vendors_protect_cols(),
  public.tg_pending_applicants_guard(), public.tg_force_created_at(),
  public.tg_bulletin_posts_protect_cols(), public.tg_bounty_signups_guard(),
  public.tg_donations_guard(), public.tg_blog_posts_protect_cols(),
  public.tg_bounty_drafts_protect_cols(), public.tg_vendor_charges_protect_cols()
FROM PUBLIC, anon, authenticated;

-- ============ sign-in challenges: several may be pending per wallet ============
ALTER TABLE public.wallet_auth_nonces DROP CONSTRAINT wallet_auth_nonces_pkey;
ALTER TABLE public.wallet_auth_nonces ADD CONSTRAINT wallet_auth_nonces_pkey PRIMARY KEY (nonce);
CREATE INDEX IF NOT EXISTS wallet_auth_nonces_wallet_idx ON public.wallet_auth_nonces (wallet_address);

-- ============ file storage ============
DROP POLICY IF EXISTS avatars_auth_insert ON storage.objects;
DROP POLICY IF EXISTS bounty_images_auth_insert ON storage.objects;
DROP POLICY IF EXISTS avatars_public_read ON storage.objects;
DROP POLICY IF EXISTS blog_covers_public_read ON storage.objects;
DROP POLICY IF EXISTS bounty_decks_public_read ON storage.objects;
DROP POLICY IF EXISTS bounty_images_public_read ON storage.objects;
DROP POLICY IF EXISTS bounty_videos_public_read ON storage.objects;
DROP POLICY IF EXISTS email_assets_public_read ON storage.objects;
DROP POLICY IF EXISTS "membership-art public read" ON storage.objects;
CREATE POLICY public_buckets_owner_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id IN ('avatars','blog-covers','bounty-decks','bounty-images','bounty-videos','membership-art','email-assets')
         AND (owner_id = (SELECT auth.uid())::text
              OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::app_role))));