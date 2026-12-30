// CLOSEDFNREGRANT.1 (C147): the functions a migration deliberately closed to
// client roles, and a reader for the ways a later migration reopens one.
//
// The one registry. tests/closed-function-regrant-guard.test.js checks every
// entry against its closing file and every later migration, and fails when a
// migration from 677 on revokes EXECUTE on a named function from
// authenticated without the function being listed here.
//
// Why a later DROP + CREATE reopens a closed function: prod's pg_default_acl
// gives authenticated (and service_role) EXECUTE on every function postgres
// creates in schema private (mig 678's deliberate default, so new policy
// helpers work). A new function object takes the default ACL, so a
// migration that drops a closed function and creates it again, or creates it
// with plain CREATE FUNCTION, reopens it unless the same file revokes it again
// after the CREATE. CREATE OR REPLACE of a function that still exists keeps
// its ACL, so on its own it is fine. In schema public the default has been
// service_role only since mig 667, so there a re-CREATE starts closed; the
// guard still wants the REVOKE (CLAUDE.md: every new function not called by a
// client states it), which also holds on a database whose defaults were reset.
//
// Fictional ids only: the repo is public.

import { sqlCode, ident, splitTop } from './sql-code.js'

/**
 * Every function closed to authenticated, anon and PUBLIC, oldest first.
 * `closedBy` is the number of the migration that closed it; `args` is the
 * signature, for the error message (the reader matches on schema + name
 * and does not tell overloads apart).
 */
export const CLOSED_FUNCTIONS = [
  { fn: 'public.create_staff_message', args: '(uuid, uuid, text, text, uuid[], text, text, uuid, timestamptz, timestamptz, integer)', closedBy: 945,
    why: 'NOTIFCENTRE.1: writes a manager\'s message to staff on the service role after the route has judged the sender (src/lib/staff-notifications/messages.js), never called by a client' },
  { fn: 'public.lock_incentive_period', args: '(text, text, jsonb, uuid, timestamptz)', closedBy: 918,
    why: 'INCPLAN.3: locks an incentive plan month or quarter on the service role from the masters-only route (src/lib/incentive-plans), never called by a client' },
  { fn: 'public.reopen_incentive_period', args: '(text, text, uuid[], text, uuid)', closedBy: 918,
    why: 'INCPLAN.3: reopens a locked incentive plan month or quarter with a reason on the service role, never called by a client' },
  { fn: 'public.record_glofox_plan_purchases', args: '(jsonb)', closedBy: 892,
    why: 'TRIALPRODUCTS.1: upserts glofox_plan_purchases for the Glofox member sync and webhook on the service role (src/lib/glofox-plan-purchases.js), never called by a client' },
  { fn: 'private.agent_jobs_guard', args: '()', closedBy: 889,
    why: 'MCPAGENT.2: BEFORE INSERT OR UPDATE trigger on agent_jobs (limit of 5 live jobs per agent, fixed agent, updated_at); a trigger fires without EXECUTE' },
  { fn: 'private.agent_job_recipients_guard', args: '()', closedBy: 889,
    why: 'MCPAGENT.2: trigger refusing a service-account profile on agent_job_recipients; a trigger fires without EXECUTE' },
  { fn: 'private.studio_agents_guard', args: '()', closedBy: 880,
    why: 'MCPAGENT.1: BEFORE INSERT OR UPDATE trigger on studio_agents (fixed studio, same organisation, service-account identity, limit of 5); a trigger fires without EXECUTE' },
  { fn: 'private.refuse_service_account_membership', args: '()', closedBy: 880,
    why: 'MCPAGENT.1: trigger refusing a profile_locations / profile_organizations row for a service account, and the flag on a profile that holds one; a trigger fires without EXECUTE' },
  { fn: 'public.merge_contacts', args: '(uuid, uuid, jsonb, text[])', closedBy: 878,
    why: 'MERGE-TX.1 / MERGEFOLD.1: folds one contact into another and deletes it, for the owner-only merge route on the service role (closed since mig 533, restated by 878), never called by a client' },
  { fn: 'public.teams_legacy_name_unique', args: '()', closedBy: 870,
    why: 'TEAMNAMES.1: trigger function keeping an event-less team name unique across its studio, never called by a client' },
  { fn: 'public.raffle_mix_price', args: '(public.raffles, integer)', closedBy: 867,
    why: 'RAFFLE.4: prices a raffle quantity for sell_raffle_tickets, never called by a client' },
  { fn: 'public.issue_raffle_order_tickets', args: '(uuid)', closedBy: 866,
    why: 'RAFFLE.3: numbers a paid online raffle order for the public routes on the service role, never called by a client' },
  { fn: 'public.sell_raffle_tickets', args: '(uuid, uuid, uuid, text, text, integer, text, uuid)', closedBy: 864,
    why: 'RAFFLE.1: sells raffle tickets for the staff till route on the service role, never called by a client' },
  { fn: 'private.upsert_projected_order', args: '(text, uuid, uuid, uuid, text, text, text, integer, text, text, text, text, timestamptz, jsonb)', closedBy: 856,
    why: 'ORDERSMORE.1: writes orders for the projection triggers, never called by a client' },
  { fn: 'private.record_order_projection_failure', args: '(text, text, uuid, text, text)', closedBy: 856,
    why: 'ORDERSMORE.1: writes error_events for the projection triggers, never called by a client' },
  { fn: 'private.project_class_booking_order', args: '()', closedBy: 856,
    why: 'ORDERSMORE.1: trigger function that writes orders; fired by class_booking_requests writes, never called by a client' },
  { fn: 'private.project_donation_order', args: '()', closedBy: 856,
    why: 'ORDERSMORE.1: trigger function that writes orders; fired by donations writes, never called by a client' },
  { fn: 'private.project_staff_payment_link_order', args: '()', closedBy: 856,
    why: 'ORDERSMORE.1: trigger function that writes orders; fired by staff_payment_links writes, never called by a client' },
  { fn: 'private.project_class_fee_order', args: '()', closedBy: 856,
    why: 'ORDERSMORE.1: trigger function that writes orders; fired by class_fees writes, never called by a client' },
  { fn: 'private.project_trial_purchase_order', args: '()', closedBy: 855,
    why: 'ORDERSTRIALS.1: trigger function that writes orders; fired by trial_purchases writes, never called by a client' },
  { fn: 'private.project_offer_purchase_order', args: '()', closedBy: 855,
    why: 'ORDERSTRIALS.1: trigger function that writes orders; fired by offer_purchases writes, never called by a client' },
  { fn: 'public.claim_order_refund', args: '(uuid, integer, text, uuid)', closedBy: 853,
    why: 'REFUNDLEDGER.1: claims a refund on any order; only the refund route calls it, as service_role' },
  { fn: 'public.finish_order_refund', args: '(uuid, text, text, text)', closedBy: 853,
    why: 'REFUNDLEDGER.1: records a refund and moves the order total; only the refund route calls it, as service_role' },
  { fn: 'public.offer_stock_counts', args: '(uuid[], text)', closedBy: 850,
    why: 'OFFERSTOCK.1: reads purchase counts and can test a buyer email; the server pages and checkout call it as service_role' },
  { fn: 'private.mobile_can_location_ids_for', args: '(uuid, text)', closedBy: 691,
    why: 'answers which locations ANY user id may act at; only the auth_ wrapper is for clients' },
  { fn: 'private.shift_template_qualification_cap', args: '()', closedBy: 695,
    why: 'a trigger function; a trigger fires without EXECUTE' },
  { fn: 'private.seed_staff_qualification_types', args: '()', closedBy: 695,
    why: 'a trigger function; a trigger fires without EXECUTE' },
  { fn: 'public.publish_sequence_steps', args: '(uuid, jsonb)', closedBy: 698,
    why: 'SECURITY DEFINER sequence publish; the server route calls it as service_role' },
  { fn: 'private.mobile_can_for', args: '(uuid, uuid, text)', closedBy: 699,
    why: 'answers a mobile permission for ANY user id' },
  { fn: 'private.get_user_role', args: '(uuid)', closedBy: 700,
    why: 'answers the role of ANY user id' },
  { fn: 'private.get_user_role_at', args: '(uuid, uuid)', closedBy: 700,
    why: 'answers the role of ANY user id at a location' },
  { fn: 'public.move_unavailable_time_off_to_availability', args: '(date)', closedBy: 703,
    why: 'AVAIL.3 data move: deletes and splits time_off_requests rows; an operator runs it as postgres' },
  { fn: 'public.restore_moved_unavailable_time_off', args: '(uuid)', closedBy: 703,
    why: 'AVAIL.3 rollback: re-inserts time_off_requests rows and deletes availability rules; operator only' },
  { fn: 'public.move_race_registration', args: '(uuid, uuid, uuid, uuid, int, int, boolean, text, uuid, text, text)', closedBy: 708,
    why: 'EVENT-MOVE.1: re-points any event entry (and its payment) to another event and clones its team; the staff/host routes judge every rule first' },
  { fn: 'private.locations_timezone_guard', args: '()', closedBy: 719,
    why: 'TZ.2: the locations.timezone validation trigger function; a trigger fires without EXECUTE' },
  // TZ.15 (mig 721) re-states the EXECUTE decision of the five functions it
  // rewrites with CREATE OR REPLACE (closed long before, by 448/667, 517, 521,
  // 622 and 641); registered here from the file that last closes them.
  { fn: 'public.hyrox_coaches_on_shift', args: '(uuid, timestamptz, timestamptz)', closedBy: 721,
    why: 'which coaches are on shift for a class window; only the service-role Hyrox reminder runner calls it' },
  { fn: 'public.list_health_monthly_stats', args: '(uuid, int, text[], text[], text[], text[])', closedBy: 721,
    why: 'INVOKER with no access check of its own over a bare location id; the route asserts location access first' },
  { fn: 'public.email_sends_monthly_stats', args: '(uuid, int)', closedBy: 721,
    why: 'INVOKER with no access check of its own over a bare location id; the route asserts location access first' },
  { fn: 'public.tombstone_staff_profile', args: '(uuid, uuid, timestamptz, boolean)', closedBy: 721,
    why: 'the permanent staff delete (bans, strips PII, removes not-started shifts); master-only route, service role' },
  { fn: 'public.claim_shift_offer', args: '(uuid, uuid)', closedBy: 721,
    why: 'claims a shift offer for any profile id; the claim route judges the caller first' },
  { fn: 'public.move_whatsapp_conversation', args: '(uuid, uuid)', closedBy: 723,
    why: 're-files or merges a WhatsApp thread at another studio of its organisation; service-role route and backfill only' },
  { fn: 'public.wa_message_location_from_conversation', args: '()', closedBy: 723,
    why: 'a trigger function (a message row follows its thread’s studio); a trigger fires without EXECUTE' },
  { fn: 'private.org_settings_customer_agent_fence', args: '()', closedBy: 729,
    why: 'a trigger function (only service_role writes org_settings.customer_agent); a trigger fires without EXECUTE' },
  // Closed since mig 251; 731 rewrites it with CREATE OR REPLACE (UN1TDUAL.1)
  // and restates the REVOKE, so it is registered from that file. 732
  // (UN1TDUAL.4) rewrites it again the same way.
  { fn: 'public.crossover_contact_ids', args: '(uuid)', closedBy: 731,
    why: 'contact ids at a studio by deal, active membership or un1t.online client; only the contacts list and search call it, on the service role' },
  // Closed since mig 513; 737 (UN1TBOOK.1) rewrites it with CREATE OR REPLACE
  // (the CANCELLED filter) and restates the REVOKE, so it is registered from
  // that file.
  { fn: 'public.campaign_outcome_stats', args: '(uuid, int)', closedBy: 737,
    why: 'INVOKER campaign outcome report over a bare campaign id; only the service-role outcomes route calls it, after its own access check' },
  { fn: 'public.sequence_outcome_stats', args: '(uuid, int)', closedBy: 876,
    why: 'SEQOUTCOME.1: automation outcome report over a bare sequence id; only the service-role outcomes route calls it, after its own access check' },
  { fn: 'private.location_whatsapp_numbers_same_org', args: '()', closedBy: 743,
    why: 'WAORGNUMBER.1: the cross-organisation fence trigger on location_whatsapp_numbers; a trigger fires without EXECUTE' },
  { fn: 'private.whatsapp_numbers_fill_organization', args: '()', closedBy: 743,
    why: 'WAORGNUMBER.1: BEFORE INSERT trigger filling whatsapp_numbers.organization_id for code that predates it; a trigger fires without EXECUTE' },
  { fn: 'private.whatsapp_numbers_switch_on_at_home', args: '()', closedBy: 743,
    why: 'WAORGNUMBER.1: SECURITY DEFINER AFTER INSERT trigger that writes the closed link table; a trigger fires without EXECUTE' },
  { fn: 'private.whatsapp_numbers_org_change_guard', args: '()', closedBy: 743,
    why: 'WAORGNUMBER.1: BEFORE UPDATE trigger refusing a number organisation change that would leave a cross-organisation link; a trigger fires without EXECUTE' },
  { fn: 'public.un1t_mirror_keep_crm_write', args: '()', closedBy: 744,
    why: 'a trigger function (a sync upsert pulled before a CRM write keeps the CRM’s un1t_* mirror row); a trigger fires without EXECUTE' },
  { fn: 'public.sync_contact_location_preferences', args: '()', closedBy: 747,
    why: 'a SECURITY DEFINER trigger function (closed since mig 490); 747 re-states the REVOKE after its CREATE OR REPLACE' },
  { fn: 'public.normalize_wa_phone', args: '(text)', closedBy: 753,
    why: 'called only inside the INVOKER contacts trigger, which service_role fires; contacts is read-only for clients' },
  // ORGCONTACTS.1 (mig 764): contact_studios is service-role only; its two
  // public functions are called only by the service-role cron / reconcile,
  // and the six private ones are trigger functions or their shared upsert.
  { fn: 'private.contact_studios_set_org', args: '()', closedBy: 764,
    why: 'ORGCONTACTS.1: BEFORE INSERT OR UPDATE trigger on contact_studios setting organization_id from the studio and refusing a cross-organisation pair; a trigger fires without EXECUTE' },
  { fn: 'private.contact_studios_freeze_keys', args: '()', closedBy: 764,
    why: 'ORGCONTACTS.1: BEFORE UPDATE trigger on contact_studios refusing a change to contact_id / location_id; a trigger fires without EXECUTE' },
  { fn: 'public.derive_contact_studio', args: '(uuid, uuid)', closedBy: 764,
    why: 'ORGCONTACTS.1: INVOKER derivation of one contact_studios row from the source tables, several of them closed; called only by private.contact_studios_upsert and the service-role reconcile' },
  { fn: 'private.contact_studios_upsert', args: '(uuid, uuid)', closedBy: 764,
    why: 'ORGCONTACTS.1: INVOKER upsert of one contact_studios row, called only by the DEFINER triggers and the reconcile' },
  { fn: 'public.reconcile_contact_studios', args: '(uuid)', closedBy: 764,
    why: 'ORGCONTACTS.1: INVOKER re-derive of every contact_studios row (writes a closed table); called only by the service-role contact-studios-reconcile cron and the mig 764 backfill' },
  { fn: 'private.contact_studios_from_contact', args: '()', closedBy: 764,
    why: 'ORGCONTACTS.1: SECURITY DEFINER AFTER INSERT trigger on contacts writing the closed contact_studios row; a trigger fires without EXECUTE' },
  // ORGCONTACTS.4 (mig 767): person groups follow the organisation.
  { fn: 'private.person_groups_set_org', args: '()', closedBy: 767,
    why: 'ORGCONTACTS.4: BEFORE INSERT trigger on person_groups filling organization_id from the studio and refusing a cross-organisation row (dropped with location_id in mig 769); a trigger fires without EXECUTE' },
  { fn: 'private.contact_studios_from_deal', args: '()', closedBy: 764,
    why: 'ORGCONTACTS.1: SECURITY DEFINER AFTER INSERT OR UPDATE OR DELETE trigger on deals writing the closed contact_studios rows; a trigger fires without EXECUTE' },
  { fn: 'private.contact_studios_from_preferences', args: '()', closedBy: 764,
    why: 'ORGCONTACTS.1: SECURITY DEFINER AFTER INSERT trigger on contact_location_preferences writing the closed contact_studios row; a trigger fires without EXECUTE' },
  // SHELLYGROUPS.2 (mig 776): a Shelly group and its members sit at one location.
  { fn: 'private.shelly_devices_group_same_location', args: '()', closedBy: 776,
    why: 'SHELLYGROUPS.2: BEFORE INSERT OR UPDATE OF group_id, location_id trigger on shelly_devices refusing a group from another location; a trigger fires without EXECUTE' },
  { fn: 'private.shelly_groups_location_frozen', args: '()', closedBy: 776,
    why: 'SHELLYGROUPS.2: BEFORE UPDATE OF location_id trigger on shelly_groups refusing a move (members would be stranded); a trigger fires without EXECUTE' },
  { fn: 'public.app_usage_summary', args: '(date, date, uuid[], uuid)', closedBy: 779,
    why: 'every staff member\'s app usage totals; read only by the master-only report routes (USAGE.1)' },
  { fn: 'public.app_usage_last_active', args: '(uuid[])', closedBy: 779,
    why: 'any staff member\'s last app use; read only by the master-only report routes (USAGE.1)' },
  { fn: 'public.un1t_bookings_stamp_cancelled_at', args: '()', closedBy: 781,
    why: 'a trigger function; a trigger fires without EXECUTE (FEES.1)' },
  { fn: 'public.class_fees_touch', args: '()', closedBy: 781,
    why: 'a trigger function; a trigger fires without EXECUTE (FEES.1)' },
  { fn: 'public.landing_page_studios_same_org', args: '()', closedBy: 792,
    why: 'a trigger function refusing a landing_page_studios row outside the page organisation; a trigger fires without EXECUTE (PAGES.1). The six private backfill helpers 792 also closes are dropped at its end' },
  { fn: 'public.contact_location_audience_scoped', args: '(uuid, uuid[], uuid[])', closedBy: 795,
    why: 'the send-path audience view scoped to an include/exclude contact-id set carried in the rpc body; called only by service-role audience code (AUDIENCEIDS.1)' },
  { fn: 'public.studio_contacts_scoped', args: '(uuid, uuid[], uuid[])', closedBy: 795,
    why: 'studio_contacts scoped to an include/exclude contact-id set carried in the rpc body; called only by service-role audience code (AUDIENCEIDS.1)' },
  { fn: 'public.create_configured_pipeline', args: '(uuid, text, text, text, text, text, jsonb, integer, uuid, jsonb)', closedBy: 815,
    why: 'PIPEBUILD.5a: INVOKER create of one offer board and its stages in one transaction, over a bare location id; only the service-role board builder calls it, after its own access check' },
  { fn: 'public.org_assistant_spend_month_cents', args: '(uuid, date)', closedBy: 806,
    why: 'ASSISTCAP.1: live staff-assistant spend for an org this billing month, the complement of org_ai_spend_month_cents (mig 421, closed the same way). Nothing calls it since the in-app assistant was retired (ASSISTRETIRE.1); it stays closed until a migration drops it, because a client that could call it would learn another org\'s spend by passing its id' },
  { fn: 'public.publish_policy_version', args: '(uuid, text, text, date, uuid)', closedBy: 841,
    why: 'POLICYATOMIC.1 atomic policy publish; the master-only admin route calls it as service_role' },
  { fn: 'public.record_policy_view_end', args: '(uuid, uuid, integer, jsonb)', closedBy: 841,
    why: 'POLICYATOMIC.1 reading-time update for ANY profile id; the views route checks ownership and calls it as service_role' },
  { fn: 'public.reconcile_contact_studios_batch', args: '(uuid, integer)', closedBy: 846,
    why: 'RECONCILEBATCH.1: DEFINER batch of the nightly contact_studios reconcile over a contact-id range; only the service-role cron calls it' },
  { fn: 'public.upsert_supplier_default', args: '(uuid, text, text, text, text, text, text)', closedBy: 872,
    why: 'INVOICEPREP.3: writes supplier coding memory for any studio; only the service-role invoice routes call it' },
  { fn: 'public.claim_invoice_analysis_batch', args: '(integer)', closedBy: 872,
    why: 'INVOICEPREP.3: claims queued invoice rows across studios for reading; only the service-role cron calls it' },
  { fn: 'public.prorated_leave_days', args: '(numeric, int, date, date)', closedBy: 877,
    why: 'LEAVEPRORATA.1: the pro-rata rule for a holiday allowance; called only by the service-role-written approval trigger and mig 877 backfill' },
  { fn: 'private.gen_tv_short_code', args: '()', closedBy: 879,
    why: 'TVDATE.1: draws a free six-character TV short code; called only by the BEFORE INSERT trigger function and the migration backfill' },
  { fn: 'private.tv_displays_set_short_code', args: '()', closedBy: 879,
    why: 'TVDATE.1: SECURITY DEFINER trigger function filling tv_displays.short_code on insert; a trigger fires without EXECUTE' },
  { fn: 'private.host_hire_fees_keep_money_rows', args: '()', closedBy: 896,
    why: 'HIREFEE.1: BEFORE DELETE trigger function refusing the delete of a venue hire fee row that records money; a trigger fires without EXECUTE' },
  { fn: 'public.trial_page_step_counts', args: '(uuid, uuid, timestamptz, timestamptz, integer)', closedBy: 928,
    why: 'TRIALPANEL.1: counts the trial page steps and sales of whatever studio it is handed, for the Ads page and its route on the service role (src/lib/ads/trial-steps.js), which judge the studio first; never called by a client' },
  { fn: 'public.archive_staff_at_studio', args: '(uuid, uuid, uuid, timestamptz, boolean)', closedBy: 934,
    why: 'STAFFARCH.1: takes a person off a studio and its coming shifts on the service role; the archive route judges the caller first' },
  { fn: 'public.restore_staff_at_studio', args: '(uuid, uuid, uuid)', closedBy: 934,
    why: 'STAFFARCH.1: gives a person their studio access back on the service role; the restore route judges the caller first' },
  { fn: 'private.clear_archive_on_link', args: '()', closedBy: 934,
    why: 'STAFFARCH.1: trigger function that clears a studio archive row when the person is given the studio again; never called directly' },
  { fn: 'private.clear_archive_of_tombstone', args: '()', closedBy: 934,
    why: 'STAFFARCH.1: trigger function that clears a permanently deleted person from the studio archive; never called directly' },
  { fn: 'private.clear_setup_of_tombstone', args: '()', closedBy: 937,
    why: 'mig 937 (ONBOARD.3): trigger function only' },
]

/** The client roles a closed function is closed to. */
export const CLIENT_ROLES = ['authenticated', 'anon', 'public']

const KINDS = '(?:function|procedure|routine)'
const TAIL = /\s+(with\s+grant\s+option|granted\s+by\b|cascade|restrict)\b[\s\S]*$/i
const rolesOf = (list) => splitTop(list.replace(TAIL, '')).map(ident)

/** 'private.get_user_role(uuid)' or '"private"."get_user_role"' -> 'private.get_user_role'; unqualified -> public. */
export function fnName(ref) {
  const parts = ref.replace(/\([\s\S]*$/, '').split('.').map(ident).filter(Boolean)
  return parts.length === 1 ? `public.${parts[0]}` : parts.slice(-2).join('.')
}

/** The functions a GRANT/REVOKE target names: a list, or ALL FUNCTIONS IN SCHEMA s (as 'schema:s'). */
function targetsOf(target) {
  const t = target.trim()
  const all = t.match(/^all\s+(?:functions|procedures|routines)\s+in\s+schema\s+([\s\S]+)$/i)
  if (all) return splitTop(all[1]).map((s) => `schema:${ident(s)}`)
  const one = t.match(new RegExp(`^${KINDS}\\s+([\\s\\S]+)$`, 'i'))
  return one ? splitTop(one[1]).map(fnName) : []
}

/**
 * The privilege events in one migration, in file order, read from its code
 * (comments blanked by sqlCode; string and $$ contents kept, so a statement
 * run from EXECUTE '…' counts):
 *   { kind: 'drop',   fns }               DROP FUNCTION/PROCEDURE/ROUTINE
 *   { kind: 'create', fns, replace }      CREATE [OR REPLACE] FUNCTION/PROCEDURE
 *   { kind: 'rename', from, to }          ALTER FUNCTION … RENAME TO …
 *   { kind: 'revoke', fns, roles }        REVOKE EXECUTE/ALL (not GRANT OPTION FOR)
 *   { kind: 'grant',  fns, roles }        GRANT EXECUTE/ALL
 * `fns` holds 'schema.name' and, for ALL FUNCTIONS IN SCHEMA s, 'schema:s'.
 * ALTER DEFAULT PRIVILEGES is skipped (it moves no existing function).
 */
export function privilegeEvents(sql) {
  const code = sqlCode(sql).replace(/\balter\s+default\s+privileges\b[^;]*/gi, (m) => ' '.repeat(m.length))
  const events = []
  const at = (re, fn) => { for (const m of code.matchAll(re)) { const e = fn(m); if (e) events.push({ ...e, index: m.index }) } }

  at(new RegExp(`\\bdrop\\s+${KINDS}\\s+(?:if\\s+exists\\s+)?([^;]+)`, 'gi'), (m) =>
    ({ kind: 'drop', fns: splitTop(m[1].replace(TAIL, '')).map(fnName) }))
  at(new RegExp(`\\bcreate\\s+(or\\s+replace\\s+)?(?:function|procedure)\\s+([\\w."$]+)\\s*\\(`, 'gi'), (m) =>
    ({ kind: 'create', fns: [fnName(m[2])], replace: Boolean(m[1]) }))
  at(new RegExp(`\\balter\\s+${KINDS}\\s+([\\w."$]+)\\s*(?:\\([^;]*?\\))?\\s+rename\\s+to\\s+([\\w"$]+)`, 'gi'), (m) => {
    const from = fnName(m[1])
    return { kind: 'rename', from, to: `${from.split('.')[0]}.${ident(m[2])}` }
  })
  at(/\brevoke\s+(grant\s+option\s+for\s+)?([^;]+?)\s+on\s+([^;]+?)\s+from\s+([^;]+)/gi, (m) => {
    if (m[1] || !/\b(execute|all)\b/i.test(m[2])) return null
    return { kind: 'revoke', fns: targetsOf(m[3]), roles: rolesOf(m[4]) }
  })
  at(/\bgrant\s+([^;]+?)\s+on\s+([^;]+?)\s+to\s+([^;]+)/gi, (m) => {
    if (!/\b(execute|all)\b/i.test(m[1])) return null
    return { kind: 'grant', fns: targetsOf(m[2]), roles: rolesOf(m[3]) }
  })
  return events.sort((a, b) => a.index - b.index)
}

/** Does a GRANT/REVOKE event reach `fn`, by name or through ALL FUNCTIONS IN its schema? */
const reaches = (e, fn) => e.fns.includes(fn) || e.fns.includes(`schema:${fn.split('.')[0]}`)

/**
 * Walk one migration for one closed function. `state` is { present, open }:
 * whether the function exists, and the client roles that can execute it.
 * Returns the state after the file. A new function object (a plain CREATE,
 * CREATE OR REPLACE after a DROP, or a RENAME onto the name) starts open to
 * every client role, the stricter reading of the default ACL; a REVOKE closes
 * the roles it names, a GRANT to a client role opens them.
 */
export function walkFunction(sql, fn, state = { present: true, open: [] }) {
  let present = state.present
  const open = new Set(state.open)
  for (const e of privilegeEvents(sql)) {
    if (e.kind === 'drop' && e.fns.includes(fn)) { present = false; open.clear() }
    else if (e.kind === 'create' && e.fns.includes(fn)) {
      if (!e.replace || !present) CLIENT_ROLES.forEach((r) => open.add(r))
      present = true
    } else if (e.kind === 'rename') {
      if (e.from === fn) { present = false; open.clear() }
      if (e.to === fn) { present = true; CLIENT_ROLES.forEach((r) => open.add(r)) }
    } else if (e.kind === 'revoke' && reaches(e, fn)) {
      for (const r of e.roles) open.delete(r)
    } else if (e.kind === 'grant' && reaches(e, fn)) {
      for (const r of e.roles) if (CLIENT_ROLES.includes(r)) open.add(r)
    }
  }
  return { present, open: CLIENT_ROLES.filter((r) => open.has(r)) }
}

/**
 * Functions one migration REVOKEs EXECUTE (or ALL) on, by name, from
 * authenticated, and leaves closed to it at the end of the file: a function it
 * revokes from every client role and then grants back to authenticated (the
 * "REVOKE ALL … FROM PUBLIC, anon, authenticated; GRANT EXECUTE … TO
 * authenticated" idiom for a client-callable function) is not closed.
 */
export function closedToAuthenticated(sql) {
  const named = [...new Set(privilegeEvents(sql)
    .filter((e) => e.kind === 'revoke' && e.roles.includes('authenticated'))
    .flatMap((e) => e.fns.filter((f) => !f.startsWith('schema:'))))]
  const allOpen = { present: true, open: CLIENT_ROLES }
  return named.filter((fn) => {
    const after = walkFunction(sql, fn, allOpen)
    return after.present && !after.open.includes('authenticated')
  })
}
