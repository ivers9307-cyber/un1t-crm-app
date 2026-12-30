// NOTIFCENTRE.1 — which website page a notification opens. The phone's own map
// is mobile/lib/notification-nav.js; the types are the same, the pages are not.
// null: nothing to open (the row can still be marked read).

const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v)
const page = (base, id) => (isId(id) ? `${base}/${id}` : base)
const week = (day) => (isDay(day) ? `/schedule?view=week&week=${day}` : '/schedule')
const chat = (id, channel) => (isId(id) ? `/communications/inbox?c=${id}${channel === 'instagram' ? '&ch=ig' : ''}` : '/communications/inbox')

export function webRouteForNotification(data) {
  switch (data?.type) {
    case 'task_reminder': return '/activities'
    case 'booking_reminder': return '/bookings'

    case 'swap_open':
    case 'swap_awaiting':
    case 'time_off_inbound':
    case 'expense_submitted':
    case 'location_excuse':
    case 'agent_request':
    case 'agent_request_expired':
    case 'agent_request_stale':
    case 'host_event_review': return '/approvals'

    case 'swap_inbound':
    case 'swap_open_pool':
    case 'swap_claimed':
    case 'swap_accepted':
    case 'swap_withdrawn':
    case 'swap_declined':
    case 'shift_offer': return '/dashboard/today'

    case 'swap_decision':
    case 'shift_offer_taken':
    case 'shift_adjusted':
    case 'shift_reminder':
    case 'shift_clash':
    case 'roster_gap': return week(data.block_date)
    case 'time_off_decision':
    case 'time_off_cancel_request':
    case 'schedule_published':
    case 'schedule_updated': return week(data.start_date)
    case 'roster_runway': return week(data.week_start)
    case 'roster_rejected':
    case 'availability_changed':
    case 'availability_moved':
    case 'qualification_digest': return '/schedule'

    case 'lead_new':
    case 'sale_new': return page('/contacts', data.contact_id)
    case 'brief_ready': return page('/briefs', data.run_id)

    case 'whatsapp_inbound':
    case 'whatsapp_agent_handoff': return chat(data.conversation_id)
    case 'instagram_inbound':
    case 'instagram_agent_handoff': return chat(data.conversation_id, 'instagram')
    case 'agent_activity': return chat(data.conversation_id, data.channel)
    case 'email_inbound': return isId(data.ticket_id) ? `/communications/mail?c=${data.ticket_id}` : '/communications/mail'
    case 'broadcast_aborted':
    case 'broadcast_schedule_failed': return '/communications'

    case 'invoice_approved':
    case 'invoice_declined': return '/invoices'
    case 'expense_approved':
    case 'expense_declined': return '/accounting'
    case 'contract_issued': return page('/account/contracts', data.contract_id)
    case 'issue':
    case 'issue_submitted':
    case 'issue_resolved': return '/issues'
    case 'host_event_published':
    case 'host_event_studio_change': return '/events'
    case 'hyrox_class': return '/hyrox'
    default: return null
  }
}
