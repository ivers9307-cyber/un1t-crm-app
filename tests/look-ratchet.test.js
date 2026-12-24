// LOOK.1: the look ratchet (scripts/check-look-ratchet.mjs). The counting and
// the raise / lower rules, on source strings; nothing here reads the repo's
// real counts, so ordinary UI work cannot break this file.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  NOT_STAFF, ceilingProblem, compare, countSource, countSources, formatRises, isStaffSource, mayWrite, serialiseCeiling,
} from '../scripts/lib/look-ratchet.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const UI = 'src/components/ui/Thing.jsx'
const count = (code, file) => {
  const { counts, error } = countSource(code, file)
  expect(error).toBeUndefined()
  return counts
}
const jsx = (body) => `export default function X({ on, c }) { return <div>${body}</div> }`

describe('hand-typed colours', () => {
  it.each([
    ['hex in a style', '<i style={{ color: "#94A3B8" }} />', 1],
    ['short, long and alpha hex', '<i a="#fff" b="#ffff" c="#ffffff" d="#ffffff80" />', 4],
    ['hex inside a class', '<i className="bg-[#1F9D57] p-2" />', 1],
    ['several hex in one string', '<i style={{ background: "linear-gradient(#000 0%, #18181E 100%)", border: "1px solid #333" }} />', 3],
    ['palette classes', '<i className="bg-red-500 text-slate-600 border-amber-200/50" />', 3],
    ['any variant prefix', '<i className="hover:bg-red-50 md:dark:text-sky-950 !border-t-rose-300 [&>td]:bg-gray-100 group-hover:ring-blue-400/20" />', 5],
    ['template literals and conditions', '<i className={`p-1 ${on ? "bg-red-500" : "bg-green-500"} text-gray-700`} />', 3],
  ])('%s', (_, body, n) => expect(count(jsx(body))).toStrictEqual({ colours: n }))

  it.each([
    ['design tokens', '<i className="bg-un1t-surface text-un1t-text tone-good bg-stage-new text-white bg-black/40" />'],
    ['links and ids', '<a href="#add" id="#fab">x</a>'],
    ['a url with a fragment', '<a data-u="/page#abc" />'],
    ['an order number', '<i title={`Order #1234`}>Invoice #123456</i>'],
    ['a longer word', '<i data-x="#facet #abc-def my-bg-red-500 bg-red-5000 red-500" />'],
  ])('not %s', (_, body) => expect(count(jsx(body))).toStrictEqual({}))

  it('not a selector or an import path', () => {
    expect(count("import x from './#abc'\ndocument.querySelector('#add')")).toStrictEqual({})
  })

  it('counts class strings held outside JSX, and in the shared parts', () => {
    expect(count("export const tones = { bad: 'bg-red-100 text-red-700' }", UI)).toStrictEqual({ colours: 2 })
  })
})

describe('text below 12px', () => {
  it('counts small arbitrary sizes with any variant', () => {
    expect(count(jsx('<i className="text-[11px] sm:text-[9.5px] !text-[10px]/[14px] text-[length:8px]" />'))).toStrictEqual({ tinyText: 4 })
  })
  it('counts inline fontSize', () => {
    expect(count(jsx('<i style={{ fontSize: 11 }} /><i style={{ fontSize: "10px" }} /><Axis fontSize={9} tick={{ fontSize: 8 }} />'))).toStrictEqual({ tinyText: 4 })
    expect(count('const labelStyle = { fontSize: 10 }')).toStrictEqual({ tinyText: 1 })
  })
  it('not 12px and up, other units, or a size that is data', () => {
    expect(count(jsx('<i className="text-[12px] text-[13px] text-[2rem] max-text-[9px]" style={{ fontSize: 12 }} />'))).toStrictEqual({})
    expect(count(jsx('<i style={{ fontSize: "1.25rem" }} /><E onChange={() => save({ fontSize: 6 })} />'))).toStrictEqual({})
    expect(count('const zone = { fontSize: 8 }')).toStrictEqual({})
  })
})

describe('raw buttons and tables', () => {
  const body = '<button type="button">a</button><button /><table><tbody /></table>'
  it('counts elements once each, not their closing tags', () => {
    expect(count(jsx(body))).toStrictEqual({ buttons: 2, tables: 1 })
  })
  it('counts React.createElement', () => {
    expect(count("React.createElement('button'); createElement('table')")).toStrictEqual({ buttons: 1, tables: 1 })
  })
  it('allows them in src/components/ui', () => expect(count(jsx(body), UI)).toStrictEqual({}))
  it('not the shared parts, lookalikes, or text', () => {
    expect(count(jsx('<Button /><Table /><Ui.button /><button-x />{"<button>"}'))).toStrictEqual({})
    expect(count("document.createElement('button')")).toStrictEqual({})
  })
})

describe('browser confirm / alert / prompt', () => {
  it('counts bare and window calls', () => {
    expect(count("if (confirm('a')) alert('b'); window.prompt('c'); window?.confirm('d'); globalThis.alert('e'); window['confirm']('f')")).toStrictEqual({ browserDialogs: 6 })
  })
  it.each([
    ['names that merely end that way', "leaveClashPrompt(1); openConfirm(); my_alert(); $confirm()"],
    ['methods of other objects', "dialog.confirm('a'); api.prompt()"],
    ['a local function', 'function X() { async function confirm() {} return () => confirm() }'],
    ['an imported or passed-in function', "import { alert } from './x'\nexport const f = ({ prompt }) => { alert(); prompt() }"],
    ['a local object called window', 'export const f = (window) => window.confirm()'],
    ['a reference that is not a call', 'export const f = { confirm: true }'],
  ])('not %s', (_, code) => expect(count(code)).toStrictEqual({}))
  it('a local function in one scope does not hide a real call in another', () => {
    expect(count("function A() { const confirm = () => {}; confirm() }\nfunction B() { confirm('x') }")).toStrictEqual({ browserDialogs: 1 })
  })
})

describe('hand-built overlays', () => {
  it.each([
    ['fixed, full screen, dimmed', '<div className="fixed inset-0 z-50 bg-black/40 p-4"><p /></div>'],
    ['blurred', '<div className="fixed inset-0 backdrop-blur-sm" />'],
    ['class order and variants', '<div className="bg-un1t-text/50 sm:inset-0 z-50 fixed" />'],
    ['conditional classes', '<div className={cn("fixed inset-0", on && "bg-black/30")} />'],
    ['template literal', '<div className={`fixed inset-0 z-40 bg-black/30 ${on ? "a" : "b"}`} />'],
    ['backdrop in a child', '<div className="fixed inset-0 z-50"><div className="absolute inset-0 bg-black/40" /><p /></div>'],
    ['inline style', '<div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.4)" }} />'],
  ])('%s', (_, body) => expect(count(jsx(body))).toStrictEqual({ overlays: 1 }))

  it('follows a class held in a same-file const', () => {
    expect(count(`const SHADE = 'fixed inset-0 bg-black/40'\n${jsx('<div className={SHADE} />')}`)).toStrictEqual({ overlays: 1 })
  })
  it('allows them in src/components/ui', () => {
    expect(count(jsx('<div className="fixed inset-0 bg-black/40" />'), UI)).toStrictEqual({})
  })
  it.each([
    ['a full screen panel with no backdrop', '<div className="fixed inset-0 bg-un1t-bg" />'],
    ['a dimmed layer inside a card', '<div className="absolute inset-0 bg-black/40" />'],
    ['a fixed bar', '<div className="fixed inset-x-0 bottom-0 bg-black/40" />'],
    ['a hover tint', '<div className="fixed inset-0 hover:bg-black/5" />'],
  ])('not %s', (_, body) => expect(count(jsx(body))).toStrictEqual({}))
})

describe('what is read', () => {
  it('ignores comments of every kind', () => {
    expect(count(`// bg-red-500 #ffffff confirm('x')
/* <button> <table> text-[9px] */
${jsx('{/* <button className="fixed inset-0 bg-black/40 bg-red-500">window.alert(1)</button> */}')}`)).toStrictEqual({})
  })
  it('an eslint-disable comment hides nothing', () => {
    expect(count(`/* eslint-disable */\n${jsx('<button />')}`)).toStrictEqual({ buttons: 1 })
  })
  it('reports a file it cannot parse', () => {
    expect(countSources({ 'src/components/Bad.jsx': 'const = 1' }).errors).toStrictEqual([expect.stringContaining('src/components/Bad.jsx:1:')])
  })
  it.each([
    ['src/app/dashboard/page.js', true],
    ['src/app/(members)/events/page.js', true],
    ['src/app/login/page.js', true],
    ['src/components/Sidebar.jsx', true],
    ['src/components/landing-page/MediaPicker.jsx', true],
    ['src/components/landing-pages/PagesList.jsx', true],
    ['src/components/landing-page/OfferPanel.jsx', false],
    ['src/app/event/[slug]/page.js', false],
    ['src/app/host/(portal)/page.js', false],
    ['src/app/(public)/[slug]/[[...rest]]/page.js', false],
    ['src/app/api/contacts/route.js', false],
    ['src/components/Sidebar.test.jsx', false],
    ['src/components/__tests__/Sidebar.jsx', false],
    ['src/lib/brands.js', false],
    ['src/app/globals.css', false],
  ])('%s is staff code: %s', (file, staff) => expect(isStaffSource(file)).toBe(staff))
  it('every excluded path exists (delete its entry with the file)', () => {
    const paths = NOT_STAFF.flatMap((e) => [e.path, ...(e.except ?? [])])
    expect(paths.filter((p) => !fs.existsSync(path.join(ROOT, p)))).toStrictEqual([])
    expect(new Set(paths).size).toBe(paths.length)
  })
})

describe('the ratchet', () => {
  const buttons = (n) => jsx('<button />'.repeat(n))
  const A = 'src/components/A.jsx'
  const B = 'src/components/B.jsx'
  const C = 'src/components/C.jsx'
  const ceiling = countSources({ [A]: buttons(3), [B]: buttons(2) })

  it('passes when nothing changed', () => {
    expect(compare(ceiling, ceiling)).toStrictEqual({ rises: [], lowerable: [] })
  })
  it('fails on a rise, naming the file, both counts and the shared part', () => {
    const { rises } = compare(countSources({ [A]: buttons(3), [B]: buttons(4), [C]: buttons(1) }), ceiling)
    expect(rises).toStrictEqual([{
      category: 'buttons', was: 5, now: 8, rose: [{ file: B, was: 2, now: 4 }, { file: C, was: 0, now: 1 }], fell: [],
    }])
    const report = formatRises(rises)
    expect(report).toContain('raw <button> elements: 5 -> 8 (+3)')
    expect(report).toContain(`${B}  2 -> 4`)
    expect(report).toContain('Button from @/components/ui')
  })
  it('one category falling does not pay for another rising', () => {
    const now = countSources({ [A]: jsx('<table />') })
    expect(compare(now, ceiling).rises.map((r) => r.category)).toStrictEqual(['tables'])
    expect(mayWrite(now, ceiling)).toBe(false)
  })
  it('renaming, splitting or moving between files is not a rise', () => {
    expect(compare(countSources({ [C]: buttons(3), [B]: buttons(2) }), ceiling).rises).toStrictEqual([])
    expect(compare(countSources({ [A]: buttons(1), [C]: buttons(2), [B]: buttons(2) }), ceiling).rises).toStrictEqual([])
  })
  it('a ceiling that is too high is only a note', () => {
    expect(compare(countSources({ [A]: buttons(1) }), ceiling)).toStrictEqual({ rises: [], lowerable: [{ category: 'buttons', was: 5, now: 1 }] })
  })
  it('writing may lower, and raises only when told to', () => {
    const higher = countSources({ [A]: buttons(9) })
    expect(mayWrite(countSources({ [A]: buttons(1) }), ceiling)).toBe(true)
    expect(mayWrite(higher, ceiling)).toBe(false)
    expect(mayWrite(higher, ceiling, { allowRaise: true })).toBe(true)
    expect(mayWrite(higher, null)).toBe(true)
  })
  it('the file is sorted, one line per file, whatever order it was read in', () => {
    const one = serialiseCeiling(countSources({ [B]: buttons(2), [A]: `${buttons(1)}\nconst x = '#fff'` }))
    const two = serialiseCeiling(countSources({ [A]: `${buttons(1)}\nconst x = '#fff'`, [B]: buttons(2) }))
    expect(one).toBe(two)
    expect(one).toContain(`    "${A}": {"colours":1,"buttons":1},\n    "${B}": {"buttons":2}\n`)
    expect(JSON.parse(one).totals).toStrictEqual({ colours: 1, tinyText: 0, buttons: 3, tables: 0, browserDialogs: 0, overlays: 0 })
    expect(() => JSON.parse(serialiseCeiling(countSources({})))).not.toThrow()
  })
  it('says why a damaged ceiling cannot be used', () => {
    expect(ceilingProblem(JSON.parse(serialiseCeiling(ceiling)))).toBeNull()
    expect(ceilingProblem({ totals: ceiling.totals })).toContain('files')
    expect(ceilingProblem({ totals: { buttons: 1 }, files: {} })).toContain('colours')
  })
})
