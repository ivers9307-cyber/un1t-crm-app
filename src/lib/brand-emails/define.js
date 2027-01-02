// TPLLOCK.1 — how a template says what its blanks are. Every blank is
// required unless it says `optional`; `fact` means only the person knows it,
// so there is never starter wording for it.

const blank = (kind) => (key, label, extra = {}) => {
  const { optional = false, ...rest } = extra
  return Object.freeze({ key, kind, label, ...(optional ? {} : { required: true }), ...rest })
}
const worded = (kind) => (key, label, max, extra = {}) => blank(kind)(key, label, { max, ...extra })

export const line = worded('line')
export const text = worded('text')
export const price = blank('price')
export const date = blank('date')
export const time = blank('time')
export const datetime = blank('datetime')
export const link = blank('link')
export const photo = blank('photo')
export const choice = (key, label, options) => blank('choice')(key, label, { options })
export const fromName = line('from_name', 'Who it is from', 40, { fact: true })

/**
 * @param {{ id: string, version: number, type: 'sales'|'marketing'|'newsletter'|'update', name: string,
 *   whenToUse: string, photo?: '16:9'|'4:3', inSequences?: boolean, fields: object[],
 *   together?: string[][], different?: string[][], body: (b: Record<string, any>, ctx: object) => string }} template
 */
export const defineTemplate = (template) => Object.freeze({ photo: null, inSequences: true, ...template })
