// MCPWRITES.2 — what create_email_template and update_email_template share.
// Not a tool (tests/agent-tools-guard.test.js NOT_TOOLS). Every read and write
// of email_templates is in src/lib/email-templates-for-agents.js (the guard
// forbids that table in this folder); this file only judges input.

import { ToolRefusal } from './registry.js'
import { isReservedTemplateName, isExcludedTemplateCategory } from '@/lib/email-templates-for-agents'

/** A name the CRM's automatic emails look templates up by is never given to an agent's template. */
export function checkTemplateName(name) {
  if (name !== undefined && isReservedTemplateName(name)) {
    throw new ToolRefusal('invalid_input', 'That name is reserved for one of the CRM\'s automatic emails. Choose another name.')
  }
}

/** A booking, reminder or purchase email is not a marketing template; an agent never makes one. */
export function checkTemplateCategory(category) {
  if (category !== undefined && isExcludedTemplateCategory(category)) {
    throw new ToolRefusal('invalid_input', 'Templates in the transactional and reminder categories are made in the CRM. Use another category, such as general.')
  }
}
