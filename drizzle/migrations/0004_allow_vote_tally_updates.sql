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

  -- Vote tallies are written by the recount trigger while the voter is the
  -- current user; let that nested update through. Direct updates stay checked.
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;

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