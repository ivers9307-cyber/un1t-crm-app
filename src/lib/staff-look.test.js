import { describe, it, expect } from 'vitest'
import { readPersonalLook, resolveLook } from './staff-look.js'

const dbReturning = (result) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: result }) }) }) })

describe('resolveLook', () => {
  it('uses the person, then the organisation, then classic', () => {
    expect(resolveLook({ personal: 'green', organization: 'classic' })).toBe('green')
    expect(resolveLook({ personal: 'classic', organization: 'green' })).toBe('classic')
    expect(resolveLook({ personal: null, organization: 'green' })).toBe('green')
    expect(resolveLook()).toBe('classic')
  })
  it('treats an unknown value as not set', () => {
    expect(resolveLook({ personal: 'blue', organization: undefined })).toBe('classic')
  })
})

describe('readPersonalLook', () => {
  it('answers null for an error, a throw, a missing row or no person', async () => {
    expect(await readPersonalLook(dbReturning(async () => ({ data: null, error: { code: '42703' } })), 'p')).toBe(null)
    expect(await readPersonalLook(dbReturning(async () => { throw new Error('down') }), 'p')).toBe(null)
    expect(await readPersonalLook(dbReturning(async () => ({ data: null })), 'p')).toBe(null)
    expect(await readPersonalLook(null, null)).toBe(null)
  })
  it('answers the saved look', async () => {
    expect(await readPersonalLook(dbReturning(async () => ({ data: { staff_look: 'green' } })), 'p')).toBe('green')
  })
})
