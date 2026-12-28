-- ============================================================
-- PathBinder — Beta-aware grant expiry + activation-trial beta guard
-- Run in: Supabase Dashboard → SQL Editor → New query
-- Idempotent (CREATE OR REPLACE; the optional backfill is re-runnable).
--
-- WHY THIS EXISTS
-- ---------------
-- Temporary grants (activation trial, friend invites) are mirrored into the
-- single `profiles.subscription_tier` field. When such a grant expires, the
-- sweep `expire_granted_tiers()` previously hard-set subscription_tier = 'free'
-- with only a stripe-subscriber guard. That is wrong for anyone whose UNDERLYING
-- entitlement is permanent and higher than free — a founding beta member
-- (permanent Vendor), a founding_shop partner (permanent Shop), or an admin.
-- If any of them ever had a trial/invite grant overlaid on their profile, its
-- expiry would silently strip their permanent tier and drop them to Free, with
-- nothing reconciling `beta_testers` back onto the profile.
--
-- This migration:
--   1) permanent_tier_floor(uuid) — computes a user's highest PERMANENT/active
--      entitlement (admin → shop; active beta grant → its tier; else free).
--   2) expire_granted_tiers() — reverts a lapsed trial/invite to that floor
--      instead of a blind 'free'. Same WHERE set, same stripe guard, same
--      return semantics; only the target tier changes. No caller change.
--   3) claim_activation_trial() — refuses the free-month trial to anyone with an
--      ACTIVE beta_testers row (they already carry a paid-tier entitlement, even
--      if their subscription_tier mirror has drifted). Belt-and-suspenders with
--      the client banner gate in pb-app.js (_activationTrialBanner).
--   4) OPTIONAL data hygiene — NULL the dated expires_at on ACTIVE founding /
--      founding_shop rows so "founding never expires" is true in the data, not
--      just enforced by the downgrade_expired_beta tier-guard.
--
-- Supersedes the claim_activation_trial() / expire_granted_tiers() bodies in
-- migration_activation_trial_and_grant_expiry.sql.
-- Depends on: tier_rank(text) (migration_subsidiary_invites.sql), beta_testers,
-- profiles.granted_tier_source / granted_tier_expires_at / trial_claimed_at.
-- ============================================================

-- 1. Permanent entitlement floor. The tier a user should hold with NO temporary
--    grant in effect: admin is permanently Shop-equivalent; any active
--    (non-revoked, non-lapsed) beta row maps to its entitlement; otherwise Free.
--    SECURITY DEFINER so it can read beta_testers/profiles past RLS when called
--    from the service-role sweep. STABLE: reads only, no writes.
CREATE OR REPLACE FUNCTION public.permanent_tier_floor(p_uid uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (
      SELECT c.tier
      FROM (
        -- Staff/admin: permanent Shop-equivalent.
        SELECT 'shop'::text AS tier
          FROM public.profiles pr
         WHERE pr.id = p_uid AND COALESCE(pr.is_admin, false) = true
        UNION ALL
        -- Any ACTIVE beta grant maps to the tier it entitles. founding and
        -- founding_shop are permanent (expires_at IS NULL); the time-limited
        -- beta tiers only count while still unexpired (a lapsed one is handled
        -- by downgrade_expired_beta, not here).
        SELECT CASE bt.tier
                 WHEN 'founding'      THEN 'vendor'
                 WHEN 'founding_shop' THEN 'shop'
                 WHEN 'collector'     THEN 'enthusiast'   -- retired, aliased
                 ELSE bt.tier
               END
          FROM public.beta_testers bt
         WHERE bt.user_id = p_uid
           AND bt.revoked_at IS NULL
           AND (bt.expires_at IS NULL OR bt.expires_at > now())
      ) c
      ORDER BY public.tier_rank(c.tier) DESC
      LIMIT 1
    ),
    'free'
  );
$$;

GRANT EXECUTE ON FUNCTION public.permanent_tier_floor(uuid) TO service_role, authenticated;

-- 2. Generalized expiry sweep — now reverts to the permanent floor, not 'free'.
--    Identical WHERE / stripe guard / return count to the previous version;
--    trial_claimed_at is still never cleared (the write-once "trial used" record).
CREATE OR REPLACE FUNCTION public.expire_granted_tiers()
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count int;
BEGIN
  UPDATE public.profiles p SET
    subscription_tier       = public.permanent_tier_floor(p.id),
    granted_tier_expires_at = NULL,
    granted_tier_source     = NULL
  WHERE p.granted_tier_source IN ('subsidiary_invite', 'activation_trial')
    AND p.granted_tier_expires_at IS NOT NULL
    AND p.granted_tier_expires_at < now()
    AND p.stripe_subscription_id IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

GRANT EXECUTE ON FUNCTION public.expire_granted_tiers() TO service_role;

-- 3. Activation trial claim — adds a beta-membership guard. All other guards,
--    messages and the 50-card server check are unchanged from
--    migration_activation_trial_and_grant_expiry.sql.
CREATE OR REPLACE FUNCTION public.claim_activation_trial()
RETURNS TABLE(success boolean, message text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_prof  public.profiles;
  v_cards int;
  v_exp   timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RETURN QUERY SELECT false, 'Must be signed in', NULL::timestamptz; RETURN;
  END IF;

  SELECT * INTO v_prof FROM public.profiles WHERE profiles.id = v_uid;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'Profile not found', NULL::timestamptz; RETURN;
  END IF;

  -- One-time only (never re-grantable, even after the grant expires).
  IF v_prof.trial_claimed_at IS NOT NULL THEN
    RETURN QUERY SELECT false, 'You''ve already used your free month.', NULL::timestamptz; RETURN;
  END IF;

  -- Never touch a paying subscriber.
  IF v_prof.stripe_subscription_id IS NOT NULL THEN
    RETURN QUERY SELECT false, 'You already have a paid subscription.', NULL::timestamptz; RETURN;
  END IF;

  -- Beta members already carry a paid-tier entitlement (founding → Vendor, etc.)
  -- even if their subscription_tier mirror has drifted to a lower value. Never
  -- offer or grant them the free-month trial (it would burn the one-time guard
  -- and, on expiry, route them through the grant sweep).
  PERFORM 1 FROM public.beta_testers bt
    WHERE bt.user_id = v_uid
      AND bt.revoked_at IS NULL
      AND (bt.expires_at IS NULL OR bt.expires_at > now());
  IF FOUND THEN
    RETURN QUERY SELECT false, 'Your beta membership already includes a plan.', NULL::timestamptz; RETURN;
  END IF;

  -- Only an upgrade — don't clobber an already-Enthusiast-or-higher tier
  -- (e.g. a friend-invite grant already in flight).
  IF tier_rank(coalesce(v_prof.subscription_tier, 'free')) >= tier_rank('enthusiast') THEN
    RETURN QUERY SELECT false, 'Your plan is already Enthusiast or higher.', NULL::timestamptz; RETURN;
  END IF;

  -- Server-verified eligibility: 50 owned (non-ghost, not sold-offline) cards.
  SELECT count(*) INTO v_cards FROM public.collection_items
    WHERE collection_items.user_id = v_uid
      AND coalesce(collection_items.is_ghost, false) = false
      AND coalesce(collection_items.sold_offline, false) = false;
  IF v_cards < 50 THEN
    RETURN QUERY SELECT false,
      ('Add ' || (50 - v_cards) || ' more card' || CASE WHEN (50 - v_cards) = 1 THEN '' ELSE 's' END
        || ' to unlock your free month.'),
      NULL::timestamptz;
    RETURN;
  END IF;

  v_exp := now() + interval '1 month';
  UPDATE public.profiles SET
    subscription_tier       = 'enthusiast',
    granted_tier_expires_at = v_exp,
    granted_tier_source     = 'activation_trial',
    trial_claimed_at        = now()
  WHERE profiles.id = v_uid;

  RETURN QUERY SELECT true, 'Enthusiast unlocked for 1 month — enjoy.', v_exp;
END $$;

GRANT EXECUTE ON FUNCTION public.claim_activation_trial() TO authenticated;

-- 4. OPTIONAL data hygiene — safe, idempotent, re-runnable.
-- founding / founding_shop are permanent by policy. Legacy rows claimed under
-- older code carry a dated expires_at (= claim + 1 year). NULL it for ACTIVE
-- (non-revoked) rows so permanence is true in the data. Revoked rows are left
-- untouched (restoring a revoked founder is a separate, deliberate action).
UPDATE public.beta_testers
   SET expires_at = NULL
 WHERE tier IN ('founding', 'founding_shop')
   AND revoked_at IS NULL
   AND expires_at IS NOT NULL;

-- Verify:
--   SELECT proname FROM pg_proc
--     WHERE proname IN ('permanent_tier_floor','claim_activation_trial','expire_granted_tiers');
--   -- Spot-check the floor for a known founding member (expect 'vendor'):
--   SELECT public.permanent_tier_floor('<founding-user-uuid>');
--   -- Dry-run the sweep (returns count reverted):
--   SELECT public.expire_granted_tiers();
