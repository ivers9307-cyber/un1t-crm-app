// MCPWABROADCAST.2 — a template variable is a contact field or typed text.
import { describe, it, expect } from 'vitest'
import {
  typedValue, isTypedValue, variableValueLabel, hasVariableValue, typedValueProblem, mappingValueFromInput, TYPED_VALUE_MAX,
} from './whatsapp-variable-values.js'

const FIELDS = ['first_name', 'name', 'email']

describe('whatsapp variable values', () => {
  it('tells typed text from a field name', () => {
    expect(isTypedValue(typedValue('Saturday'))).toBe(true)
    for (const v of ['first_name', '', null, undefined, 5, [], { text: 5 }, { field: 'x' }]) expect(isTypedValue(v), JSON.stringify(v)).toBe(false)
  })

  it('reads either as what a person sees, and knows a blank one', () => {
    expect(variableValueLabel({ text: 'Saturday 7 December' })).toBe('Saturday 7 December')
    expect(variableValueLabel('first_name')).toBe('first_name')
    expect(variableValueLabel(undefined)).toBe('')
    expect(variableValueLabel({ nope: 1 })).toBe('')
    expect(hasVariableValue({ text: ' ' })).toBe(false)
    expect(hasVariableValue({ text: 'x' })).toBe(true)
    expect(hasVariableValue('summer2026')).toBe(true)
    expect(hasVariableValue('')).toBe(false)
    // Never "[object Object]": an empty typed value is not a value.
    expect(hasVariableValue({ text: '' })).toBe(false)
  })

  it('refuses typed text WhatsApp would reject', () => {
    expect(typedValueProblem('Saturday 7 December')).toBeNull()
    expect(typedValueProblem('  ')).toMatch(/empty/)
    expect(typedValueProblem('x'.repeat(TYPED_VALUE_MAX + 1))).toMatch(/longer/)
    expect(typedValueProblem('a\nb')).toMatch(/one line/)
    expect(typedValueProblem('a\tb')).toMatch(/one line/)
    expect(typedValueProblem('a    b')).toMatch(/four or more spaces/)
  })

  it('stores what is typed into the editor box: a known field as a field, anything else as typed text', () => {
    expect(mappingValueFromInput('first_name', FIELDS)).toBe('first_name')
    expect(mappingValueFromInput(' email ', FIELDS)).toBe('email')
    expect(mappingValueFromInput('Saturday 7 December', FIELDS)).toEqual({ text: 'Saturday 7 December' })
    // A word that is a contact column but not an offered field is typed text: it is sent as that word.
    expect(mappingValueFromInput('phone', FIELDS)).toEqual({ text: 'phone' })
    expect(mappingValueFromInput('   ', FIELDS)).toBe('')
    expect(mappingValueFromInput('', FIELDS)).toBe('')
  })
})
