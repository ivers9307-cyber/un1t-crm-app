-- 910 PROMOSTAMP.1 — clear the Class Pack stamps a free offer's own credits made.
--
-- Richard, 11 Dec 2026: "Clear false stamps". A promo that grants 4 or more
-- free class credits on Glofox fills the same credit balance a bought class
-- pack fills, so the member sync stamped contacts.pack_customer_at at the
-- claim, and that stamp is for good. The acquisition classifier reads it
-- before its Cold rule, so a claimant marked Cold went to the Class Pack pile
-- once the offer's claim ran out, and one who was not went there instead of
-- Dormant. The sync no longer makes the stamp while an offer claim is live
-- (loadOfferPackGuardForContact, src/lib/pipeline-claims.js). This clears the
-- ones it had already made.
--
-- 🔴 APPLY ONLY AFTER the PROMOSTAMP.1 code is deployed. Before it, the next
-- member sync (about every 30 minutes) stamps again anyone who still holds 4
-- or more credits, with a date this file's window no longer reaches.
--
-- WHOSE STAMP: a contact stamped at or after one of their own promo claims
-- (granted, or handled by staff) and inside that promo's own expires_in_days,
-- where the promo is a Glofox one of 4 or more credits (4 is the sync's own
-- threshold, PIPELINE_THRESHOLDS.PACK_CUSTOMER_MIN_CREDITS). Anyone who has
-- paid for a class pack on the offers page keeps their stamp, whenever they
-- paid: that is a class pack bought (src/lib/pipeline-pack-purchases.js).
-- On 11 Dec 2026 that was 29 contacts of 378 stamped, all from one open week,
-- every stamp within a day of its claim.
--
-- WHAT FOLLOWS: nothing is sent. At the next placing pass a cleared claimant
-- who was marked Cold and holds fewer than 4 credits goes to the Cold pile;
-- everyone else stays where they are.
--
-- DATA ONLY: contacts.pack_customer_at on the selected rows.
--
-- IDEMPOTENT: a second run finds nothing to clear.
--
-- The self-checks fail the transaction, and so clear nothing, when more than
-- v_most stamps match, or when the number of stamps did not fall by exactly
-- the number selected (one of them did not clear, or another one went too).
--
-- grant: none (no new relation)

BEGIN;

DO $$
DECLARE
  -- 29 on 11 Dec 2026. More than this is not more claimants (the one promo of
  -- this kind is over): it is a wrong selection, so nothing is cleared.
  v_most          constant int := 60;
  v_ids           uuid[];
  v_selected      int;
  v_stamps_before int;
  v_stamps_after  int;
BEGIN
  SELECT count(*) INTO v_stamps_before FROM public.contacts WHERE pack_customer_at IS NOT NULL;

  SELECT coalesce(array_agg(DISTINCT c.id), '{}'::uuid[])
    INTO v_ids
    FROM public.contacts c
    JOIN public.corp_promo_claims cl ON cl.contact_id = c.id
    JOIN public.corp_promos p ON p.location_id = cl.location_id AND p.key = cl.promo_key
   WHERE cl.status IN ('granted', 'handled')
     AND p.platform = 'glofox'
     AND p.credits >= 4
     AND c.pack_customer_at >= cl.created_at
     AND c.pack_customer_at < cl.created_at + make_interval(days => p.expires_in_days)
     AND NOT EXISTS (
       SELECT 1
         FROM public.offer_purchases op
         JOIN public.sale_offers so ON so.id = op.offer_id
        WHERE op.contact_id = c.id
          AND op.state = 'paid'
          AND so.category = 'class_pack');

  v_selected := coalesce(array_length(v_ids, 1), 0);
  IF v_selected > v_most THEN
    RAISE EXCEPTION 'PROMOSTAMP.1: % stamps match, more than the % this migration may clear', v_selected, v_most;
  END IF;

  UPDATE public.contacts
     SET pack_customer_at = NULL
   WHERE id = ANY (v_ids);

  SELECT count(*) INTO v_stamps_after FROM public.contacts WHERE pack_customer_at IS NOT NULL;
  IF v_stamps_after <> v_stamps_before - v_selected THEN
    RAISE EXCEPTION 'PROMOSTAMP.1: stamps fell from % to %, not by the % selected', v_stamps_before, v_stamps_after, v_selected;
  END IF;

  RAISE NOTICE 'PROMOSTAMP.1: cleared % Class Pack stamps made by a free offer''s own credits', v_selected;
END $$;

COMMIT;
