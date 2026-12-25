// FLOW-GRAPH Phase 2: shared per-type presentation for the builder. Icons, chip
// colours (messages to a person are plum, everything else is quiet) and the
// types an operator can add. The pure one-line summaries live in
// src/lib/sequences/graph/view.js (describeNode); this is the visual half.
import {
  Mail, MessageCircle, MessageSquare, Hourglass, Tag, PencilLine,
  ClipboardList, Webhook, GitBranch, ArrowRightCircle, CircleDot, UserPlus,
} from 'lucide-react'

const MESSAGE = 'bg-tone-plum text-tone-plum-ink'
const QUIET = 'bg-tone-neutral text-tone-neutral-ink'

export const NODE_STYLES = {
  email: { icon: Mail, chip: MESSAGE, label: 'Email' },
  whatsapp: { icon: MessageCircle, chip: MESSAGE, label: 'WhatsApp' },
  sms: { icon: MessageSquare, chip: MESSAGE, label: 'SMS' },
  wait: { icon: Hourglass, chip: QUIET, label: 'Wait' },
  apply_tag: { icon: Tag, chip: QUIET, label: 'Apply tag' },
  update_field: { icon: PencilLine, chip: QUIET, label: 'Update field' },
  internal_task: { icon: ClipboardList, chip: QUIET, label: 'Internal task' },
  webhook: { icon: Webhook, chip: QUIET, label: 'Webhook' },
  branch: { icon: GitBranch, chip: QUIET, label: 'Branch' },
  // RETIRED (FUNNEL.1) — not addable (see ADDABLE_TYPES); style kept so
  // legacy drafts containing the node still render a labelled card.
  move_pipeline_stage: { icon: ArrowRightCircle, chip: QUIET, label: 'Move pipeline (retired)' },
  glofox_provision: { icon: UserPlus, chip: QUIET, label: 'Create in Glofox' },
}

export function styleForType(type) {
  return NODE_STYLES[type] || { icon: CircleDot, chip: QUIET, label: type }
}

// Types an operator can add in the linear builder. `branch` is excluded here —
// branch authoring (two-lane wiring) lands in the next PR; existing branchy
// graphs render read-only until then. `move_pipeline_stage` was retired in
// FUNNEL.1 (stage is classifier-derived; the executor no-ops), and `sms` with
// Twilio in TWILIO-RETIRE.1 — both keep a style so a legacy draft still renders.
export const ADDABLE_TYPES = [
  'email', 'whatsapp', 'wait',
  'apply_tag', 'update_field', 'internal_task', 'glofox_provision', 'webhook',
]
