-- 878 — MERGEFOLD.1: the contact merge folds contact_studios instead of
-- re-pointing it.
--
-- WHY
-- ───
-- merge_contacts (mig 533) re-points EVERY column that references contacts(id),
-- read from pg_constraint at call time. Mig 764 (20 Oct 2026) added
-- contact_studios with trg_contact_studios_freeze_keys, which raises 23514 on
-- any UPDATE of contact_id: "a relationship never moves; insert a new row".
--
-- The dedupe pass (unique index (contact_id, location_id)) deletes the loser's
-- row where the survivor has one at the same studio, which is every same-studio
-- merge. But the deals trigger (contact_studios_from_deal) and the loser being
-- primary at that studio put the row back, and a loser at a studio the survivor
-- is not at keeps its row anyway. Either way the re-point then hits the freeze
-- trigger and the whole merge rolls back. Seen on 29 Nov 2026, on the first
-- merge anyone ran through the function after mig 764: nothing was changed,
-- and no merge could succeed for a contact holding a deal.
--
-- WHAT CHANGES
-- ────────────
-- One table, contact_studios, is FOLDED: a studio only the loser was at is
-- inserted for the survivor (an insert is what the freeze trigger asks for); a
-- studio both were at keeps the survivor's row, widened by the loser's. The
-- table is then left out of the dedupe and the re-point (c_folded). The loser's
-- rows go with the loser, by the FK's ON DELETE CASCADE.
--
-- The fold is plain SQL on the table and does not call
-- private.contact_studios_upsert: this function is SECURITY INVOKER and
-- service_role has no USAGE on schema private (mig 838). The nightly
-- reconcile_contact_studios re-derives kind, status, source and stage from the
-- source rows; the fold only makes sure no relationship or membership fact is
-- lost in between. The un1t.online membership facts (mig 770) are sync-owned
-- and never derived, so they are carried explicitly.
--
-- Everything else in the function is mig 533's text, unchanged. Same
-- signature, same grants, same return shape (folded gains a
-- "contact_studios.contact_id" count).
--
-- APPLY: before the code deploys (there is no code change: the function is the
-- fix). Forward-only, idempotent (create or replace), touches no data.

create or replace function public.merge_contacts(
  p_survivor_id  uuid,
  p_loser_id     uuid,
  p_merged_fields jsonb,
  p_merged_tags   text[]
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public
as $$
declare
  -- Every column the caller may stamp onto the survivor. Mirrors the FIELDS
  -- list in pickMergedFields (src/lib/contact-merge.js) plus created_at, which
  -- that function only emits when the loser's is older. id and location_id are
  -- deliberately absent — a merge never moves a contact between locations.
  c_stampable constant text[] := array[
    'name', 'first_name', 'last_name',
    'email', 'phone', 'label',
    'glofox_member_id', 'trial_credits_remaining',
    'lead_source', 'lead_created_at',
    'last_emailed_at',
    'created_at'
  ];

  -- Tables whose rows are FOLDED into the survivor's own rows instead of being
  -- re-pointed (mig 878). Left out of the dedupe and the re-point; each has its
  -- own block below. A new table that freezes its contact_id goes here, with
  -- a fold of its own.
  c_folded constant text[] := array['contact_studios'];

  v_survivor_loc uuid;
  v_loser_loc    uuid;
  v_bad_key      text;
  v_fk           record;
  v_idx          record;
  v_sql          text;
  v_pred         text;
  v_join         text;
  v_set          text;
  v_count        bigint;
  v_folded       jsonb := '{}'::jsonb;
  v_survivor     jsonb;
  v_studios      bigint := 0;
begin
  if p_survivor_id is null or p_loser_id is null then
    raise exception 'merge_contacts: survivorId and loserId required';
  end if;
  if p_survivor_id = p_loser_id then
    raise exception 'merge_contacts: cannot merge a contact with itself';
  end if;

  -- Lock both contacts in a deterministic (id) order, so two operators merging
  -- the same pair from opposite directions queue instead of deadlocking.
  perform 1 from public.contacts where id = least(p_survivor_id, p_loser_id) for update;
  perform 1 from public.contacts where id = greatest(p_survivor_id, p_loser_id) for update;

  select location_id into v_survivor_loc
    from public.contacts where id = p_survivor_id;
  if not found then
    raise exception 'merge_contacts: survivor % not found', p_survivor_id;
  end if;
  select location_id into v_loser_loc
    from public.contacts where id = p_loser_id;
  if not found then
    raise exception 'merge_contacts: loser % not found', p_loser_id;
  end if;

  -- Same guard the JS carried. IS DISTINCT FROM matches its `!==` on both
  -- edges: two NULL locations pass, NULL vs a value does not.
  if v_survivor_loc is distinct from v_loser_loc then
    raise exception 'merge_contacts: contacts must be at the same location';
  end if;

  -- Whitelist the stamp payload. An unrecognised key is an error, not a
  -- silently dropped field — see the header.
  select k into v_bad_key
    from jsonb_object_keys(coalesce(p_merged_fields, '{}'::jsonb)) as k
   where k <> all (c_stampable)
   limit 1;
  if v_bad_key is not null then
    raise exception 'merge_contacts: % is not a mergeable contact field', v_bad_key;
  end if;

  -- ── Guard: a self-referencing FK on contacts would make the passes below
  -- rewrite or delete contacts rows themselves. There is none today; if one is
  -- ever added, stop rather than guess.
  perform 1
     from pg_constraint con
    where con.contype = 'f'
      and con.confrelid = 'public.contacts'::regclass
      and con.conrelid  = 'public.contacts'::regclass;
  if found then
    raise exception 'merge_contacts: contacts now references itself — the merge needs a decision about that FK before it can run';
  end if;

  -- ── Guard: composite FKs. Every referencing FK is single-column today and
  -- the re-point below assumes it. A composite one needs its own rule.
  perform 1
     from pg_constraint con
     join pg_class cl on cl.oid = con.conrelid
    where con.contype = 'f'
      and con.confrelid = 'public.contacts'::regclass
      and array_length(con.conkey, 1) > 1;
  if found then
    raise exception 'merge_contacts: a composite foreign key to contacts exists — the re-point cannot handle it';
  end if;

  -- ── PASS 1 — rows that reference BOTH contacts ────────────────────────
  -- SET NULL columns are nulled (the row outlives the person); anything else
  -- takes the whole row (the row IS the relation). See the header.
  for v_fk in
    select cl.relname as tbl,
           array_agg(att.attname order by att.attname)   as cols,
           array_agg(att.attname order by att.attname)
             filter (where con.confdeltype = 'n')        as null_cols
      from pg_constraint con
      join pg_class cl        on cl.oid = con.conrelid
      join pg_namespace ns    on ns.oid = cl.relnamespace
      join unnest(con.conkey) as k(attnum) on true
      join pg_attribute att   on att.attrelid = cl.oid and att.attnum = k.attnum
     where con.contype = 'f'
       and con.confrelid = 'public.contacts'::regclass
       and ns.nspname = 'public'
       and cl.relkind in ('r', 'p')
     group by cl.relname
    having count(*) > 1
     order by cl.relname
  loop
    -- "names the survivor in one of its contact columns AND the loser in one"
    v_sql := format('(%s) and (%s)',
      (select string_agg(format('%I = $1', c), ' or ') from unnest(v_fk.cols) c),
      (select string_agg(format('%I = $2', c), ' or ') from unnest(v_fk.cols) c));

    if v_fk.null_cols is not null and array_length(v_fk.null_cols, 1) = array_length(v_fk.cols, 1) then
      -- Every contacts FK on this table is ON DELETE SET NULL → the schema says
      -- the row outlives the person, so keep it and drop the loser's side.
      v_set := (select string_agg(format('%I = case when %I = $2 then null else %I end', c, c, c), ', ')
                  from unnest(v_fk.cols) c);
      execute format('update public.%I set %s where %s', v_fk.tbl, v_set, v_sql)
        using p_survivor_id, p_loser_id;
    else
      -- At least one is CASCADE/RESTRICT → the row IS the relation, and a
      -- relation between someone and themselves is not one. Take the row.
      execute format('delete from public.%I where %s', v_fk.tbl, v_sql)
        using p_survivor_id, p_loser_id;
    end if;
  end loop;

  -- ── PASS 2 — dedupe, so the re-point cannot violate a unique index ────
  -- Mirrors dedupePreUpdate's ordering: every dedupe happens before any
  -- re-point, exactly as the JS did.
  for v_idx in
    select cl.relname                                   as tbl,
           fkatt.attname                                as fk_col,
           ix.indexrelid,
           pg_get_expr(ix.indpred, ix.indrelid)         as pred,
           -- KEY columns only. An INCLUDE (covering) column rides in indkey but
           -- takes no part in the uniqueness, so treating one as a dedupe key
           -- would under-delete and let the re-point hit 23505. None of today's
           -- indexes have one; indnkeyatts keeps that true if one appears.
           (select array_agg(a2.attname order by ik.ord)
              from unnest(ix.indkey::smallint[]) with ordinality as ik(attnum, ord)
              join pg_attribute a2
                on a2.attrelid = cl.oid and a2.attnum = ik.attnum
             where ik.ord <= ix.indnkeyatts
               and a2.attname <> fkatt.attname)         as other_cols
      from pg_constraint con
      join pg_class cl       on cl.oid = con.conrelid
      join pg_namespace ns   on ns.oid = cl.relnamespace
      join unnest(con.conkey) as k(attnum) on true
      join pg_attribute fkatt on fkatt.attrelid = cl.oid and fkatt.attnum = k.attnum
      join pg_index ix       on ix.indrelid = cl.oid and ix.indisunique
     where con.contype = 'f'
       and con.confrelid = 'public.contacts'::regclass
       and ns.nspname = 'public'
       and cl.relkind in ('r', 'p')
       -- The FK column must be one of the index's KEY columns for a re-point to
       -- be able to violate it; being merely INCLUDEd is not enough.
       and exists (
         select 1
           from unnest(ix.indkey::smallint[]) with ordinality as kk(attnum, ord)
          where kk.attnum = fkatt.attnum and kk.ord <= ix.indnkeyatts)
       -- An expression index cannot be reasoned about column-wise. There are
       -- none over a contacts FK today; if one appears, the re-point below
       -- would simply raise 23505 and roll the merge back, which is the safe
       -- direction — so this skips rather than blocking every merge.
       and ix.indexprs is null
       and cl.relname <> all (c_folded)
     order by cl.relname, fkatt.attname
  loop
    -- The index predicate comes back with UNQUALIFIED column names. In the
    -- outer DELETE they bind to the target table; inside the EXISTS they bind
    -- to merge_src, the innermost range table. That is exactly the "apply the
    -- predicate to both sides" the partial-index case needs.
    v_pred := case when v_idx.pred is null then '' else ' and (' || v_idx.pred || ')' end;
    v_join := coalesce(
      (select string_agg(format('merge_src.%I = public.%I.%I', c, v_idx.tbl, c), ' and ')
         from unnest(v_idx.other_cols) c),
      '');
    if v_join <> '' then v_join := ' and ' || v_join; end if;

    execute format(
      'delete from public.%I
        where %I = $2 %s
          and exists (select 1 from public.%I as merge_src
                       where merge_src.%I = $1 %s %s)',
      v_idx.tbl, v_idx.fk_col, v_pred,
      v_idx.tbl, v_idx.fk_col, v_pred, v_join)
      using p_survivor_id, p_loser_id;
  end loop;


  -- ── FOLD — contact_studios (mig 878) ──────────────────────────────────
  -- One row per (contact, studio), and trg_contact_studios_freeze_keys (mig
  -- 764) refuses an UPDATE of contact_id: "a relationship never moves; insert
  -- a new row". So the loser's rows are folded into the survivor's here and
  -- left out of passes 2 and 3. Nothing deletes the loser's rows by hand: the
  -- deals trigger re-creates one as the loser's deals move, and the cascade
  -- from the final contacts delete takes them all.
  --
  -- A studio only the loser was at: the survivor gets a copy of the row.
  insert into public.contact_studios
         (contact_id, location_id, organization_id, kind, status, source, stage_slug,
          first_seen_at, last_seen_at, ended_at,
          membership_plan, membership_status, membership_since, membership_ended_at)
  select p_survivor_id, l.location_id, l.organization_id, l.kind, l.status, l.source, l.stage_slug,
         l.first_seen_at, l.last_seen_at, l.ended_at,
         l.membership_plan, l.membership_status, l.membership_since, l.membership_ended_at
    from public.contact_studios l
   where l.contact_id = p_loser_id
     and not exists (select 1 from public.contact_studios s
                      where s.contact_id = p_survivor_id and s.location_id = l.location_id);
  get diagnostics v_count = row_count;
  v_studios := v_count;

  -- A studio both were at: the survivor's row wins, widened by the loser's.
  -- The stronger kind (member > client > lead), active if either is, the
  -- earlier first_seen_at, the later last_seen_at, and the loser's un1t.online
  -- membership facts only where the survivor's row has none (all four move
  -- together, so both membership CHECKs hold). The nightly reconcile re-derives
  -- kind, status, source and stage from the source rows afterwards.
  update public.contact_studios s
     set kind = case
                  when 'member' in (s.kind, l.kind) then 'member'
                  when 'client' in (s.kind, l.kind) then 'client'
                  else 'lead'
                end,
         status   = case when 'active' in (s.status, l.status) then 'active' else 'ended' end,
         ended_at = case when 'active' in (s.status, l.status) then null else s.ended_at end,
         stage_slug    = coalesce(s.stage_slug, l.stage_slug),
         first_seen_at = least(s.first_seen_at, l.first_seen_at),
         last_seen_at  = greatest(s.last_seen_at, l.last_seen_at),
         membership_plan     = case when s.membership_status is null then l.membership_plan     else s.membership_plan     end,
         membership_since    = case when s.membership_status is null then l.membership_since    else s.membership_since    end,
         membership_ended_at = case when s.membership_status is null then l.membership_ended_at else s.membership_ended_at end,
         membership_status   = coalesce(s.membership_status, l.membership_status)
    from public.contact_studios l
   where s.contact_id = p_survivor_id
     and l.contact_id = p_loser_id
     and l.location_id = s.location_id;
  get diagnostics v_count = row_count;
  v_studios := v_studios + v_count;
  if v_studios > 0 then
    v_folded := v_folded || jsonb_build_object('contact_studios.contact_id', v_studios);
  end if;

  -- ── PASS 3 — re-point every referencing column at the survivor ────────
  -- Idempotent: a second run matches no rows and folds nothing.
  for v_fk in
    select cl.relname as tbl, att.attname as col
      from pg_constraint con
      join pg_class cl      on cl.oid = con.conrelid
      join pg_namespace ns  on ns.oid = cl.relnamespace
      join unnest(con.conkey) as k(attnum) on true
      join pg_attribute att on att.attrelid = cl.oid and att.attnum = k.attnum
     where con.contype = 'f'
       and con.confrelid = 'public.contacts'::regclass
       and ns.nspname = 'public'
       and cl.relkind in ('r', 'p')
       and cl.relname <> all (c_folded)
     order by cl.relname, att.attname
  loop
    execute format('update public.%I set %I = $1 where %I = $2',
                   v_fk.tbl, v_fk.col, v_fk.col)
      using p_survivor_id, p_loser_id;
    get diagnostics v_count = row_count;
    if v_count > 0 then
      -- Same "<table>.<column>" → count shape the JS returned, zero-count
      -- entries omitted, so the UI contract is unchanged.
      v_folded := v_folded || jsonb_build_object(v_fk.tbl || '.' || v_fk.col, v_count);
    end if;
  end loop;

  -- ── Stamp the survivor — AFTER the re-points, as before ───────────────
  -- jsonb_populate_record is seeded with the survivor's CURRENT row, so keys
  -- absent from p_merged_fields keep their existing value. That is what makes
  -- pickMergedFields' "omit created_at unless the loser's is older" work.
  update public.contacts c
     set name                    = m.name,
         first_name              = m.first_name,
         last_name               = m.last_name,
         email                   = m.email,
         phone                   = m.phone,
         label                   = m.label,
         glofox_member_id        = m.glofox_member_id,
         trial_credits_remaining = m.trial_credits_remaining,
         lead_source             = m.lead_source,
         lead_created_at         = m.lead_created_at,
         last_emailed_at         = m.last_emailed_at,
         created_at              = m.created_at,
         tags                    = coalesce(p_merged_tags, c.tags)
    from jsonb_populate_record(
           (select cc from public.contacts cc where cc.id = p_survivor_id),
           coalesce(p_merged_fields, '{}'::jsonb)
         ) m
   where c.id = p_survivor_id;

  get diagnostics v_count = row_count;
  if v_count = 0 then
    -- Kept from the JS as the invariant it always was. Unreachable in practice
    -- now (the row is locked above), but a stamp that silently touches nothing
    -- must never be reported as a merge. The MESSAGE changed on purpose: the
    -- JS told the operator the fold had already happened and a re-run was safe,
    -- which was true of an unprotected sequence and is the opposite of true
    -- here — this raise rolls the entire merge back.
    raise exception
      'merge_contacts: failed to stamp survivor % with the merged fields (the update matched no row). The whole merge has been ROLLED BACK: loser % still exists and nothing has moved.',
      p_survivor_id, p_loser_id;
  end if;

  delete from public.contacts where id = p_loser_id;

  select to_jsonb(c) into v_survivor from public.contacts c where c.id = p_survivor_id;
  return jsonb_build_object('survivor', v_survivor, 'folded', v_folded);
end;
$$;

comment on function public.merge_contacts(uuid, uuid, jsonb, text[]) is
  'MERGE-TX.1 (mig 533; mig 878 folds contact_studios) — folds the loser contact into the survivor in ONE transaction: dedupe by unique index, fold the per-studio rows (contact_studios never moves: its rows are merged into the survivor''s), re-point every other referencing FK, stamp the survivor, delete the loser. The referencing tables and the dedupe keys are read from pg_constraint/pg_index at call time, NOT hard-coded, so a table added later is covered without an edit. Takes the already-merged field values from the caller (pickMergedFields / mergeTagArrays in src/lib/contact-merge.js) and whitelists them; it does NO permission or location-access check of its own beyond requiring both contacts to share a location — the caller runs the owner/master role check first. service_role only.';

revoke execute on function public.merge_contacts(uuid, uuid, jsonb, text[])
  from public, anon, authenticated;
grant execute on function public.merge_contacts(uuid, uuid, jsonb, text[])
  to service_role;

-- Self-check: the function folds contact_studios and no longer re-points it.
do $$
declare v_src text;
begin
  select prosrc into v_src from pg_proc
   where oid = 'public.merge_contacts(uuid, uuid, jsonb, text[])'::regprocedure;
  if v_src not like '%c_folded%' or v_src not like '%insert into public.contact_studios%' then
    raise exception 'mig 878: merge_contacts does not fold contact_studios';
  end if;
end $$;
