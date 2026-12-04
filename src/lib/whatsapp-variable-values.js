// MCPWABROADCAST.2 — what a WhatsApp template variable can be mapped to.
//
// A `variable_mapping` value is one of:
//   - a STRING: a contact field name (`first_name`), resolved per recipient by
//     resolveContactField (src/lib/whatsapp.js). A string that names no field
//     is sent as written (the old "literal fallback"), which is ambiguous: the
//     word `email` typed as text is read as the contact's email column.
//   - `{ text: '…' }`: a TYPED value, sent exactly as written to everyone. It
//     is never read as a field, whatever it says.
//
// The broadcast editor and the MCP broadcast tools write typed values in the
// second form; every older row keeps working in the first.
//
// Pure (no IO, no Next imports): the editor imports it too.

export const TYPED_VALUE_MAX = 200

/** A typed value for a mapping. */
export const typedValue = (text) => ({ text: String(text ?? '') })

/** True for a `{ text }` mapping value. */
export function isTypedValue(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) && typeof value.text === 'string'
}

/** A mapping value as a person reads it: the typed text, or the field name. */
export function variableValueLabel(value) {
  if (isTypedValue(value)) return value.text
  return typeof value === 'string' ? value : ''
}

/** True when a mapping value is set (a field name, or typed text that is not blank). */
export function hasVariableValue(value) {
  return variableValueLabel(value).trim() !== ''
}

/**
 * Why typed text cannot go in a template variable, or null. Meta refuses a
 * parameter holding a new line, a tab or four spaces in a row (132018).
 */
export function typedValueProblem(text) {
  const s = String(text ?? '')
  if (!s.trim()) return 'The text is empty.'
  if (s.length > TYPED_VALUE_MAX) return `The text is longer than ${TYPED_VALUE_MAX} characters.`
  if (/[\n\r\t]/.test(s)) return 'The text must be one line: WhatsApp refuses a new line or a tab in a variable.'
  if (/ {4,}/.test(s)) return 'The text has four or more spaces in a row, which WhatsApp refuses in a variable.'
  return null
}

/**
 * What the editor stores for something typed into a variable box: a known
 * field name stays a field, anything else is typed text, blank is unset.
 */
export function mappingValueFromInput(input, fieldNames) {
  const s = String(input ?? '')
  if (s.trim() === '') return ''
  if (fieldNames.includes(s.trim())) return s.trim()
  return typedValue(s)
}
