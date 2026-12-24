import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { CHART_SERIES, chartColor, chartSeries, chartTheme } from './chart-theme.js'

describe('chartColor', () => {
  it('reads the look variable', () => {
    expect(chartColor('accent')).toBe('rgb(var(--un1t-accent))')
  })
  it('takes an opacity, zero included', () => {
    expect(chartColor('subtle', 0.08)).toBe('rgb(var(--un1t-subtle) / 0.08)')
    expect(chartColor('subtle', 0)).toBe('rgb(var(--un1t-subtle) / 0)')
  })
})

describe('chartSeries', () => {
  it('starts with the accent and goes round past the end', () => {
    expect(chartSeries(0)).toBe(chartColor('accent'))
    expect(chartSeries(CHART_SERIES.length)).toBe(CHART_SERIES[0])
  })
  it('has no repeated colour', () => {
    expect(new Set(CHART_SERIES).size).toBe(CHART_SERIES.length)
  })
})

describe('chartTheme', () => {
  const css = readFileSync(path.resolve(import.meta.dirname, '../app/globals.css'), 'utf8')
  const all = JSON.stringify([chartTheme, CHART_SERIES])

  it('has no fixed colour, so it follows the look', () => {
    expect(all).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
  it('only uses variables that globals.css defines', () => {
    const used = [...new Set(all.match(/--un1t-[a-z-]+/g))]
    expect(used.length).toBeGreaterThan(0)
    // A missing variable makes the colour invalid and the shape falls back to black.
    expect(used.filter((name) => !css.includes(`${name}:`))).toEqual([])
  })
})
