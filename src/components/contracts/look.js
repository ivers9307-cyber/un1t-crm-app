// What the contract screens share: the words and colour of each status, and a
// few class strings.

/** The studio's view of a contract. */
export const ISSUER_STATUS = {
  issued: { label: 'Sent', long: 'Sent · awaiting signature', tone: 'apricot' },
  viewed: { label: 'Viewed', long: 'Viewed · awaiting signature', tone: 'apricot' },
  signed: { label: 'Signed', long: 'Signed', tone: 'mint' },
  declined: { label: 'Declined', long: 'Declined', tone: 'rose' },
  revoked: { label: 'Revoked', long: 'Revoked', tone: 'neutral' },
  draft: { label: 'Draft', long: 'Draft', tone: 'neutral' },
}

/** The same contract, as the person it is for reads it. */
export const RECIPIENT_STATUS = {
  issued: { label: 'Awaiting your signature', tone: 'apricot' },
  viewed: { label: 'Awaiting your signature', tone: 'apricot' },
  signed: { label: 'Signed', tone: 'mint' },
  declined: { label: 'Declined', tone: 'rose' },
  revoked: { label: 'Withdrawn', tone: 'neutral' },
}

/** A small button on these screens is a full finger tall on a phone. */
export const TOUCH = 'max-md:min-h-[44px]'

/** The paper a contract is previewed on: the same black on white it prints as. */
export const PAPER = 'overflow-auto rounded-lg border border-un1t-border bg-white p-4 text-gray-900 md:p-6'

/** The buttons that end a form or a step: side by side, stacked on a phone. */
export const FORM_ACTIONS = 'flex gap-2 max-md:flex-col-reverse max-md:[&_button]:min-h-[44px]'
