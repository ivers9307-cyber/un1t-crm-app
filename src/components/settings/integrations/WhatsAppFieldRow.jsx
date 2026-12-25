// A labelled field row shared by the WhatsApp settings forms: the studio tab's
// cards (WhatsAppIntegrationTab) and the organisation's number forms
// (OrgWhatsAppNumbers). One copy, so the two cannot drift.

export function Row({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-un1t-text">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-un1t-subtle">{hint}</span>}
    </label>
  )
}
