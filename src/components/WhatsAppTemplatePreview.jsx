// A WhatsApp-style bubble for a Meta components array. Extracted from
// WATemplateEditor so the pipeline builder can show follow-up wording the
// same way. components: [{ type: 'HEADER'|'BODY'|'FOOTER'|'BUTTONS', ... }]
export default function WhatsAppTemplatePreview({ components }) {
  const list = Array.isArray(components) ? components : []
  const header = list.find((c) => c.type === 'HEADER')
  const body = list.find((c) => c.type === 'BODY')
  const footer = list.find((c) => c.type === 'FOOTER')
  const buttons = list.find((c) => c.type === 'BUTTONS')?.buttons || []
  const headerFormat = header?.format || (header?.text ? 'TEXT' : 'NONE')

  return (
    <div className="rounded-xl bg-tone-mint p-4 green:rounded-[16px]">
      <div className="max-w-[260px] rounded-lg bg-un1t-bg p-3 shadow-sm">
        {headerFormat === 'TEXT' && header?.text && (
          <p className="mb-1 break-words text-sm font-bold text-un1t-text">{header.text}</p>
        )}
        {['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerFormat) && (
          <div className="mb-2 flex h-32 items-center justify-center rounded bg-un1t-control text-xs text-un1t-subtle">
            [{headerFormat}]
          </div>
        )}
        <p className="whitespace-pre-wrap break-words text-sm text-un1t-text">
          {body?.text || 'Your message body here...'}
        </p>
        {footer?.text && (
          <p className="mt-2 break-words text-xs text-un1t-subtle">{footer.text}</p>
        )}
        <p className="mt-1 text-right text-xs text-un1t-subtle">12:00</p>
      </div>
      {buttons.length > 0 && (
        <div className="mt-1 space-y-1 max-w-[260px]">
          {buttons.map((btn, i) => (
            <div key={i} className="rounded-lg bg-un1t-bg px-3 py-2 text-center shadow-sm">
              <span className="break-words text-sm font-medium text-un1t-accent">{btn.text || 'Button'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
