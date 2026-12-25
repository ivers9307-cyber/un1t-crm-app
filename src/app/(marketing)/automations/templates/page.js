// /automations/templates — the Automation recipes gallery.
//
// Operator-facing browse-and-install surface for the pre-built
// sequence recipes in src/lib/sequence-templates.js. Server-
// rendered list of cards grouped by category; each card has an
// "Install" button that clones the recipe into a fresh draft
// automation and lands the operator in the editor.
//
// COMMS-IA.4 — the operator-facing word here is RECIPE, not template.
// "Templates" means email + WhatsApp content (/communications/templates),
// and one word for two unrelated things sent people to the wrong page.
// The route, the API, SEQUENCE_TEMPLATES and every identifier are
// deliberately unchanged — this was a labels-only rename, and "recipe" is
// the word sequence-templates.js and this page's own copy already used.
//
// The older SequenceTemplatePicker modal on the automations home
// still works for muscle-memory; this page is the discoverable
// home for recipes so operators can scan + compare without
// being inside the modal.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { SEQUENCE_TEMPLATES, TEMPLATE_CATEGORIES } from '@/lib/sequence-templates'
import { PageHeader } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import InstallTemplateButton from '@/components/InstallTemplateButton'

export const dynamic = 'force-dynamic'

// Pretty-print the snake_case trigger_type values used internally
// into something readable. Mirrors the labels in
// /automations/page.js (AutomationsFlowList) — keep these in sync when new
// triggers are added.
const triggerLabels = {
  manual: 'Manually enrolled',
  booking_created: 'Any booking made',
  first_booking: 'First-ever booking',
  status_change: 'Contact status changes',
  event_reminder: 'Before a booked event',
  tag_added: 'Tag is added',
  race_registered: 'Race signup',
  race_finished: 'Race finished',
  order_completed: 'Order completed',
  order_failed: 'Order payment failed',
  order_abandoned: 'Order abandoned',
  anniversary: 'Yearly anniversary',
  inactivity: 'Member goes quiet',
  achievement_unlocked: 'Heart-rate achievement',
  contact_created: 'New lead created',
  pipeline_stage_change: 'Pipeline stage change',
  membership_state_change: 'Membership state change',
  un1t_account_created: 'New un1t.online account',
  // FLOW2 (mig 131) — inbound webhook trigger.
  webhook: 'External webhook POST',
}

// Step types in words for the one-line summary of each recipe. An unknown
// type shows its own name.
const stepWords = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  wait: 'Wait',
  branch: 'Branch',
  apply_tag: 'Tag',
  update_field: 'Set field',
  internal_task: 'Task',
  webhook: 'Webhook',
  // move_pipeline_stage was RETIRED in FUNNEL.1 (stage is classifier-
  // derived); no template ships it any more.
}

export default async function AutomationRecipesGallery() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // Same permission gate as the sequences list page — operators
  // who can manage email sequences can install recipes.
  // SEC-AUTOMATION-BUILDER-GATE.1 — this used to redirect to
  // /communications, but that route's own layout gates on
  // email/whatsapp/email_inbox and bounces to '/' when none are
  // held, so a non-email holder here would double-bounce through a
  // page they can't use anyway. Flattened to redirect straight home.
  if (!hasPermission(user, 'email')) redirect('/')

  // Group recipes by category, preserving the order declared in
  // TEMPLATE_CATEGORIES. Anything with a category not in the list
  // ends up in a trailing "Other" bucket so it's still visible.
  const groups = new Map()
  for (const cat of TEMPLATE_CATEGORIES) groups.set(cat, [])
  for (const t of SEQUENCE_TEMPLATES) {
    const cat = TEMPLATE_CATEGORIES.includes(t.category) ? t.category : 'Other'
    if (!groups.has(cat)) groups.set(cat, [])
    groups.get(cat).push(t)
  }
  // Drop empty categories so we don't render headers with no cards.
  const visibleGroups = [...groups.entries()].filter(([, list]) => list.length > 0)

  return (
    <div className="max-w-7xl px-4 pb-8 md:px-8">
      <Link href="/automations" className={`${TEXT_LINK} mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm`}>
        <ArrowLeft size={16} aria-hidden="true" /> Back to automations
      </Link>
      <PageHeader
        title="Automation recipes"
        context="Ready-made automations to start from. Install one as a draft, then change its trigger, steps, words and timing like any other."
      />

      <div className="space-y-8">
        {visibleGroups.map(([cat, items]) => (
          <section key={cat}>
            <h2 className="mb-2 text-lg font-bold text-un1t-text">{cat}</h2>
            <ul className="divide-y divide-un1t-border border-y border-un1t-border">
              {items.map((t) => <Recipe key={t.id} template={t} />)}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}

function Recipe({ template }) {
  const steps = template.steps || []
  return (
    <li className="flex flex-wrap items-start gap-x-10 gap-y-3 py-4">
      <div className="min-w-0 flex-[1_1_320px] space-y-1">
        <h3 className="text-[15px] font-semibold text-un1t-text">{template.name}</h3>
        <p className="max-w-prose text-sm text-un1t-subtle">{template.description}</p>
        <p className="text-sm text-un1t-text">
          Starts: {triggerLabels[template.trigger_type] || template.trigger_type.replace(/_/g, ' ')}
        </p>
        <p className="text-sm text-un1t-subtle">
          {steps.length} step{steps.length === 1 ? '' : 's'}: {steps.map((s) => `${stepWords[s.step_type] || s.step_type}${delayWords(s)}`).join(', ')}
        </p>
      </div>
      <InstallTemplateButton templateId={template.id} templateName={template.name} />
    </li>
  )
}

/** " after 2d 3h", or nothing when the step follows straight on. */
function delayWords(step) {
  if (!step.delay_days && !step.delay_hours) return ''
  const parts = []
  if (step.delay_days) parts.push(`${step.delay_days}d`)
  if (step.delay_hours) parts.push(`${step.delay_hours}h`)
  if (step.delay_minutes) parts.push(`${step.delay_minutes}m`)
  return ` after ${parts.join(' ')}`
}
