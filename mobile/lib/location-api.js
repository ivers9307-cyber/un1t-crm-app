// ONBOARD.7 — the calls behind the location page. All theirs alone; the server
// refuses anybody viewing as them.
import { api } from './api'

export const askToBeExcused = (note) => api('/api/me/location-excuse', { method: 'POST', body: note ? { note } : {} })
export const getClockInShifts = () => api('/api/attendance/clock-in')
export const clockIn = (assignment_id) => api('/api/attendance/clock-in', { method: 'POST', body: { assignment_id } })
/** A manager's answer. @param {'excuse'|'close'} decision */
export const answerLocationExcuse = (id, decision) => api(`/api/schedule/location-excuses/${encodeURIComponent(id)}`, { method: 'POST', body: { decision } })
