// The WhatsApp template list and the preview-and-send step, shared by the
// closed-window composer (the only way to send then) and the open window's
// "+" menu, so the two can never drift apart. Display only: WAInbox holds the
// state and does the sending.
import { groupWaTemplates, UNGROUPED_LABEL } from '@shared/wa-template-groups'
import {
  bodyVariableSlots, templateSendBlock, SEND_BLOCK_TEXT, renderTemplatePreview, buildTemplateSend,
} from '@shared/wa-template-send'
import { Send, X } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { ICON_BUTTON, INPUT, TOUCH, bubbleClasses } from './styles'

export function WATemplateList({ templates, search, onSearch, onSelect, onClose }) {
  // WA-TPL-GROUPS: bucketed by operator-set display_group (mig 450), filtered
  // by the search box; Ungrouped renders last.
  const templateGroups = groupWaTemplates(templates, search)
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-base font-bold text-un1t-text">Choose a template</p>
        <Button type="button" variant="ghost" size="icon" icon={X} aria-label="Close" onClick={onClose} className={ICON_BUTTON} />
      </div>
      {templates.length === 0 ? (
        <p className="py-2 text-sm text-un1t-subtle">No approved templates available. Create one in WhatsApp → Templates.</p>
      ) : (
        <div>
          <input
            type="text"
            value={search}
            onChange={e => onSearch(e.target.value)}
            placeholder="Search templates…"
            aria-label="Search templates"
            className={`${INPUT} mb-2`}
          />
          <div className="max-h-56 space-y-2 overflow-auto">
            {templateGroups.map(group => (
              <div key={group.label}>
                {/* A lone Ungrouped bucket (nobody has set groups yet) needs no header. */}
                {!(templateGroups.length === 1 && group.label === UNGROUPED_LABEL) && (
                  <p className="px-3 pb-0.5 pt-1 text-sm font-semibold text-un1t-subtle">{group.label}</p>
                )}
                {group.templates.map(t => {
                  const bodyComp = t.components?.find(c => c.type === 'BODY')
                  const block = templateSendBlock(t)
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelect(t)}
                      disabled={!!block}
                      className="block w-full rounded-lg px-3 py-2 text-left transition-colors enabled:hover:bg-un1t-surface disabled:cursor-not-allowed disabled:opacity-60 max-md:min-h-[44px]"
                    >
                      <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-un1t-text">
                        {t.name}
                        {t.quality_rating === 'RED' && <Tag tone="rose">Low quality</Tag>}
                        {t.quality_rating === 'YELLOW' && <Tag tone="apricot">Medium quality</Tag>}
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-un1t-subtle">{bodyComp?.text || 'No body text'}</span>
                      {!!block && <span className="mt-0.5 block text-sm text-tone-apricot-ink">{SEND_BLOCK_TEXT[block]}</span>}
                    </button>
                  )
                })}
              </div>
            ))}
            {templateGroups.length === 0 && (
              <p className="px-3 py-2 text-sm text-un1t-subtle">No templates match &ldquo;{search}&rdquo;.</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export function WATemplateSend({ selectedTemplate, templateVars, onVarsChange, onChangeTemplate, onSend, sending }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="min-w-0 break-words text-base font-bold text-un1t-text">Template: {selectedTemplate.name}</p>
        <Button type="button" variant="ghost" size="sm" onClick={onChangeTemplate} className={TOUCH}>Change</Button>
      </div>
      <div className={`${bubbleClasses('customer')} mb-3 max-h-48 overflow-y-auto border border-un1t-border`}>
        <p className="whitespace-pre-wrap break-words text-[15px]">{renderTemplatePreview(selectedTemplate, templateVars)}</p>
      </div>
      {/* WATPLLOG.1: one box per DISTINCT {{n}}, in number order, which is how
          Meta takes them; a repeated {{1}} is one box. */}
      {bodyVariableSlots(selectedTemplate).length > 0 && (
        <div className="mb-3 space-y-2">
          {bodyVariableSlots(selectedTemplate).map((n) => {
            const num = String(n)
            return (
              <label key={num} className="flex items-center gap-2">
                <span className="w-12 shrink-0 text-sm text-un1t-subtle">{`{{${num}}}`}</span>
                <input
                  type="text"
                  value={templateVars[num] || ''}
                  onChange={e => onVarsChange({ ...templateVars, [num]: e.target.value })}
                  placeholder={num === '1' ? 'e.g. first name' : `Variable ${num}`}
                  className={INPUT}
                />
              </label>
            )
          })}
        </div>
      )}
      <Button
        type="button"
        icon={Send}
        onClick={onSend}
        disabled={sending || !buildTemplateSend(selectedTemplate, templateVars).ok}
        className="w-full max-md:min-h-[44px]"
      >
        {sending ? 'Sending...' : 'Send template'}
      </Button>
    </div>
  )
}
