import { describe, it, expect } from 'vitest'
import { STUDIO_TRAVEL_MINUTES, minutesOfDay, needsTravelBetween, shiftPairClash, travelGapLabel, clashAnywayText } from './studio-travel.js'

const at = (location_id, start, end, kind) => ({ location_id, start, end, kind })

describe('studio travel (CROSSGAP.1)', () => {
  it('is thirty minutes', () => {
    expect(STUDIO_TRAVEL_MINUTES).toBe(30)
  })

  it('reads HH:MM and HH:MM:SS, nothing else', () => {
    expect(minutesOfDay('09:15')).toBe(555)
    expect(minutesOfDay('09:15:00')).toBe(555)
    expect(minutesOfDay('')).toBeNull()
    expect(minutesOfDay(null)).toBeNull()
    expect(minutesOfDay('25:00')).toBeNull()
  })

  it('an overlap is an overlap at any studio, the same one included, and touching ends are not', () => {
    expect(shiftPairClash(at('hatch', '05:45', '09:00'), at('still', '05:45', '08:00'))).toEqual({ type: 'overlap' })
    expect(shiftPairClash(at('hatch', '09:00', '10:00'), at('hatch', '09:30', '10:30'))).toEqual({ type: 'overlap' })
    expect(shiftPairClash(at('hatch', '09:00', '10:00', 'admin'), at('hatch', '09:30', '10:30', 'admin'))).toEqual({ type: 'overlap' })
    expect(shiftPairClash(at('hatch', '09:00', '10:00'), at('hatch', '10:00', '11:00'))).toBeNull()
  })

  it('two class shifts at two studios closer than thirty minutes need travel time, either order', () => {
    expect(shiftPairClash(at('hatch', '05:45', '09:00'), at('still', '09:15', '10:30'))).toEqual({ type: 'travel', gap_minutes: 15 })
    expect(shiftPairClash(at('still', '09:15', '10:30'), at('hatch', '05:45', '09:00'))).toEqual({ type: 'travel', gap_minutes: 15 })
    expect(shiftPairClash(at('still', '12:15', '13:30'), at('hatch', '13:30', '14:00'))).toEqual({ type: 'travel', gap_minutes: 0 })
    expect(shiftPairClash(at('still', '12:15', '13:30'), at('hatch', '13:59', '15:00'))).toEqual({ type: 'travel', gap_minutes: 29 })
    expect(shiftPairClash(at('still', '12:15', '13:30'), at('hatch', '14:00', '15:00'))).toBeNull()
  })

  it('back-to-back at one studio, an admin shift, or an unknown studio never needs travel time', () => {
    expect(shiftPairClash(at('hatch', '09:00', '10:00'), at('hatch', '10:05', '11:00'))).toBeNull()
    expect(shiftPairClash(at('still', '12:15', '13:30'), at('hatch', '13:30', '13:45', 'admin'))).toBeNull()
    expect(shiftPairClash(at('still', '12:15', '13:30', 'admin'), at('hatch', '13:30', '13:45'))).toBeNull()
    expect(shiftPairClash(at(null, '12:15', '13:30'), at('hatch', '13:30', '13:45'))).toBeNull()
    expect(needsTravelBetween(at('a'), at('b', null, null, 'class'))).toBe(true)
    expect(needsTravelBetween(at('a'), at('a'))).toBe(false)
  })

  it('a window that ends before it starts, or has no times, never clashes', () => {
    expect(shiftPairClash(at('hatch', '10:00', '09:00'), at('still', '09:00', '09:30'))).toBeNull()
    expect(shiftPairClash(at('hatch', null, '09:00'), at('still', '08:00', '09:30'))).toBeNull()
  })

  it('takes another limit when asked', () => {
    expect(shiftPairClash(at('a', '09:00', '10:00'), at('b', '10:40', '11:00'), { travelMinutes: 45 })).toEqual({ type: 'travel', gap_minutes: 40 })
  })

  it('labels the gap in whole minutes', () => {
    expect(travelGapLabel(15)).toBe('15 min')
    expect(travelGapLabel(0)).toBe('0 min')
  })

  it('asks "anyway?" in the server\'s sentences, each once', () => {
    expect(clashAnywayText(['One.', 'Two.', 'One.', null], 'Assign')).toBe('One.\nTwo.\n\nAssign anyway?')
    expect(clashAnywayText(['One.'], 'Save')).toBe('One.\n\nSave anyway?')
  })
})
