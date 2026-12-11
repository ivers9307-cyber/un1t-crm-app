// COLDMOVE.1 — how the board's columns take a fresh server page.
import { describe, it, expect } from 'vitest'
import { adoptServerPage } from './pipeline-board-columns.js'

const card = (id, stage_id, extra = {}) => ({ id, stage_id, title: id, contacts: { id: `c-${id}` }, ...extra })
const ids = (columns) => Object.fromEntries(Object.entries(columns).map(([k, v]) => [k, v.map((d) => d.id)]))
const TWO = [{ id: 's-1' }, { id: 's-2' }]

describe('adoptServerPage — a column the server sent whole', () => {
  const a = card('a', 's-1')
  const b = card('b', 's-1')
  const c = card('c', 's-2')
  const shown = { 's-1': [a, b], 's-2': [c] }
  const prev = { deals: [a, b, c], counts: { 's-1': 2, 's-2': 1 } }

  it('drops a card the server no longer lists (a lead just marked Cold)', () => {
    const next = { stages: TWO, deals: [card('b', 's-1'), card('c', 's-2')], counts: { 's-1': 1, 's-2': 1 } }
    expect(ids(adoptServerPage(shown, prev, next))).toEqual({ 's-1': ['b'], 's-2': ['c'] })
  })

  it('draws a card in the column the server now puts it in, and only there', () => {
    const next = { stages: TWO, deals: [card('b', 's-1'), card('a', 's-2'), card('c', 's-2')], counts: { 's-1': 1, 's-2': 2 } }
    expect(ids(adoptServerPage(shown, prev, next))).toEqual({ 's-1': ['b'], 's-2': ['a', 'c'] })
  })

  it('adds a card that is new on the server, in the server\'s order', () => {
    const next = { stages: TWO, deals: [card('n', 's-1'), card('a', 's-1'), card('b', 's-1'), card('c', 's-2')], counts: { 's-1': 3, 's-2': 1 } }
    expect(ids(adoptServerPage(shown, prev, next))).toEqual({ 's-1': ['n', 'a', 'b'], 's-2': ['c'] })
  })

  it('carries the server\'s fresh card, not the one drawn before', () => {
    const fresh = card('a', 's-1', { title: 'renamed' })
    const next = { stages: TWO, deals: [fresh, card('b', 's-1'), card('c', 's-2')], counts: { 's-1': 2, 's-2': 1 } }
    expect(adoptServerPage(shown, prev, next)['s-1'][0]).toBe(fresh)
  })

  it('reads a missing count as the size of the page sent', () => {
    const next = { stages: TWO, deals: [card('b', 's-1'), card('c', 's-2')], counts: {} }
    expect(ids(adoptServerPage(shown, prev, next))).toEqual({ 's-1': ['b'], 's-2': ['c'] })
  })
})

describe('adoptServerPage — a column the server sent the first page of', () => {
  const ONE = [{ id: 's-1' }]
  const a = card('a', 's-1')
  const b = card('b', 's-1')
  const x = card('x', 's-1')
  const y = card('y', 's-1')
  // Two cards from the server, two more fetched with Load more.
  const shown = { 's-1': [a, b, x, y] }
  const prev = { deals: [a, b], counts: { 's-1': 120 } }

  it('keeps the pages loaded since when the server reports the column unchanged', () => {
    const next = { stages: ONE, deals: [card('a', 's-1'), card('b', 's-1')], counts: { 's-1': 120 } }
    expect(ids(adoptServerPage(shown, prev, next))).toEqual({ 's-1': ['a', 'b', 'x', 'y'] })
  })

  it('still refreshes the first page\'s cards in an unchanged column, and leaves the loaded ones as they are', () => {
    const freshA = card('a', 's-1', { title: 'renamed' })
    const next = { stages: ONE, deals: [freshA, card('b', 's-1')], counts: { 's-1': 120 } }
    const out = adoptServerPage(shown, prev, next)['s-1']
    expect(out[0]).toBe(freshA)
    expect(out[2]).toBe(x)
  })

  it('restarts from the server\'s first page when the total changed', () => {
    const next = { stages: ONE, deals: [card('a', 's-1'), card('b', 's-1')], counts: { 's-1': 119 } }
    expect(ids(adoptServerPage(shown, prev, next))).toEqual({ 's-1': ['a', 'b'] })
  })

  it('restarts from the server\'s first page when that page changed', () => {
    const next = { stages: ONE, deals: [card('b', 's-1'), card('z', 's-1')], counts: { 's-1': 120 } }
    expect(ids(adoptServerPage(shown, prev, next))).toEqual({ 's-1': ['b', 'z'] })
  })

  it('restarts from the server\'s first page when its order changed', () => {
    const next = { stages: ONE, deals: [card('b', 's-1'), card('a', 's-1')], counts: { 's-1': 120 } }
    expect(ids(adoptServerPage(shown, prev, next))).toEqual({ 's-1': ['b', 'a'] })
  })
})

describe('adoptServerPage — the board\'s stages', () => {
  it('draws a stage the board did not have before from the server page', () => {
    const next = { stages: [{ id: 's-9' }], deals: [card('q', 's-9')], counts: { 's-9': 1 } }
    expect(ids(adoptServerPage({}, { deals: [], counts: {} }, next))).toEqual({ 's-9': ['q'] })
  })

  it('has no column for a stage the server no longer sends', () => {
    const a = card('a', 's-1')
    const g = card('g', 's-gone')
    const next = { stages: [{ id: 's-1' }], deals: [card('a', 's-1')], counts: { 's-1': 1 } }
    expect(Object.keys(adoptServerPage({ 's-1': [a], 's-gone': [g] }, { deals: [a, g], counts: { 's-1': 1, 's-gone': 1 } }, next))).toEqual(['s-1'])
  })

  it('gives a stage with no cards an empty column', () => {
    const next = { stages: TWO, deals: [card('a', 's-1')], counts: { 's-1': 1, 's-2': 0 } }
    expect(ids(adoptServerPage({}, { deals: [], counts: {} }, next))).toEqual({ 's-1': ['a'], 's-2': [] })
  })
})
