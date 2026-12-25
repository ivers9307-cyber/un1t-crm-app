// Meta's own words for a template's status, category and quality, in sentence
// case, and the Tag tone that goes with each.
export const inWords = (code) => (code ? code.charAt(0).toUpperCase() + code.slice(1).toLowerCase().replace(/_/g, ' ') : '')

export const STATUS_TONE = { APPROVED: 'mint', REJECTED: 'rose', DISABLED: 'rose', PAUSED: 'apricot', PENDING: 'apricot' }

export const QUALITY_TONE = { GREEN: 'mint', YELLOW: 'apricot', RED: 'rose' }

/** Where a rejection is appealed. */
export const MANAGER_URL = 'https://business.facebook.com/wa/manage/message-templates/'
