import { describe, it, expect } from 'vitest'
import { homeTopDetail } from './home-logic'

describe('homeTopDetail', () => {
  it('names the studio only when the phone is confirmed there', () => {
    expect(homeTopDetail({ physStatus: 'at_studio', studioName: 'Hatch Street' })).toBe('You’re at Hatch Street')
  })
  it('never claims a place while it is still checking', () => {
    const detail = homeTopDetail({ physStatus: 'loading', studioName: 'Hatch Street' })
    expect(detail).toBe('Checking where you are')
    expect(detail).not.toMatch(/You’re at|Hatch/)
  })
  it('says what the page shows everywhere else', () => {
    for (const physStatus of ['loading', 'offsite', 'unknown', undefined]) {
      expect(homeTopDetail({ physStatus })).toBe('Your next 7 days')
    }
    expect(homeTopDetail({ physStatus: 'offsite', studioName: 'Hatch Street' })).toBe('Your next 7 days')
    expect(homeTopDetail({ physStatus: 'at_studio', studioName: '' })).toBe('Your next 7 days')
  })
})
