'use client'

import { useState, useRef } from 'react'
import { INPUT } from '@/components/field-classes'
import { COLOUR_INPUT, ZONE_PANEL } from './EditorFrame'
import { setRunStyle, clearRunStyle, rangeStyle, lineRangeAt, shiftRuns } from '@/lib/tv-template'

// TV-TEMPLATE.2 — weight options offered on the push screen.
const PUSH_FONT_WEIGHTS = [
  { value: 400, label: 'Regular' },
  { value: 600, label: 'Semibold' },
  { value: 700, label: 'Bold' },
  { value: 800, label: 'Extrabold' },
  { value: 900, label: 'Black' },
]

// TV-TEMPLATE.4 — quick-insert emoji palette for the zone editor.
const PUSH_EMOJIS = [
  '🔥', '💪', '🏆', '⚡', '✅', '❌', '⭐', '🎯',
  '⏰', '📅', '📍', '💯', '👏', '🙌', '🤝', '🚀',
  '❤️', '🏃', '🏋️', '🤸', '🥇', '➕', '‼️', '👉',
]

// ── Per-zone push editor ────────────────────────────────────────
//
// TV-TEMPLATE.5 / TV-STYLE.5 — on the push screen each zone gets
// its text, an emoji palette, a per-selection / per-line style
// toolbar (size, colour, bold, underline), and full zone-level
// styling controls. Size is exact (no auto-fit); position + box
// size are set by dragging on the preview. Everything is
// snapshotted into tv_content.template_values.

export default function ZonePushEditor({ zone, value, onChange }) {
  const v = value || {}
  const taRef = useRef(null)
  // Last selection (or collapsed caret) the user made in the
  // textarea. A real mouse click on a toolbar button blurs the
  // textarea and the live selection can be gone by the time the
  // click handler runs — so we capture it continuously (on select /
  // mouseup / keyup / blur, and on each button's own mousedown) and
  // the style handlers use the captured range. Mirrored into state
  // so the B/U active indicators re-render as the caret moves.
  const selRef = useRef({ start: 0, end: 0 })
  const [sel, setSel] = useState({ start: 0, end: 0 })
  const [selColor, setSelColor] = useState('#FFD400')
  const [selNote, setSelNote] = useState('')
  const cls = `${INPUT} w-full`

  function captureSelection() {
    const ta = taRef.current
    if (!ta) return
    const next = { start: ta.selectionStart ?? 0, end: ta.selectionEnd ?? 0 }
    selRef.current = next
    setSel(s => (s.start === next.start && s.end === next.end) ? s : next)
  }

  // TV-STYLE.5 — the range a style edit applies to: the highlighted
  // text if the selection is non-empty, else the whole line under
  // the caret.
  function targetOf(r) {
    return r.end > r.start ? r : lineRangeAt(v.text ?? '', r.start)
  }

  // The runs a style edit starts from. A legacy colour-only push
  // carries v.colorRuns with no v.styleRuns — those seed the edit
  // (colour runs are valid style runs), and the first style edit
  // blanks colorRuns in the same patch (see styleEdit) so clearing
  // a colour here actually removes the legacy run resolveZone would
  // otherwise keep folding in underneath.
  const editRuns = Array.isArray(v.styleRuns)
    ? v.styleRuns
    : (Array.isArray(v.colorRuns) ? v.colorRuns : [])

  // Uniform style over the current target — drives the B/U active
  // states and the toggle direction.
  const target = targetOf(sel)
  const targetStyle = rangeStyle(editRuns, target.start, target.end)

  // Run one style operation against the captured target and write
  // the result to v.styleRuns (migrating legacy colorRuns on the
  // first edit).
  function styleEdit(fn) {
    const r = targetOf(selRef.current)
    if (!(r.end > r.start)) { setSelNote('Click into a line or highlight some text first.'); return }
    setSelNote('')
    const patch = { styleRuns: fn(editRuns, r.start, r.end) }
    if (!Array.isArray(v.styleRuns) && Array.isArray(v.colorRuns) && v.colorRuns.length > 0) {
      patch.colorRuns = []
    }
    onChange(patch)
    requestAnimationFrame(() => {
      taRef.current?.focus()
      taRef.current?.setSelectionRange(r.start, r.end)
    })
  }

  // B / U flip on uniformity: whole target already has the prop →
  // clear it there, else set it everywhere in the target.
  function toggleProp(prop) {
    styleEdit((runs, start, end) => (
      rangeStyle(runs, start, end)[prop] === true
        ? clearRunStyle(runs, start, end, [prop])
        : setRunStyle(runs, start, end, { [prop]: true })
    ))
  }
  // Size steps the target's uniform effective size (falling back to
  // the zone size) by ±1, clamped to the 2–40 fontSize range.
  function stepSize(delta) {
    styleEdit((runs, start, end) => {
      const eff = rangeStyle(runs, start, end).fontSize ?? (v.fontSize ?? zone.fontSize ?? 6)
      return setRunStyle(runs, start, end, { fontSize: Math.min(40, Math.max(2, eff + delta)) })
    })
  }
  function paintColor() {
    styleEdit((runs, start, end) => setRunStyle(runs, start, end, { color: selColor }))
  }
  // Clears EVERY style prop (size, colour, bold, underline) on the
  // target — back to the zone's base styling.
  function clearStyles() {
    styleEdit((runs, start, end) => clearRunStyle(runs, start, end))
  }

  // Any text edit remaps the runs so styling stays attached to the
  // same words through inserts + deletes. The captured selection is
  // dropped — offsets no longer apply.
  function changeText(next) {
    selRef.current = { start: 0, end: 0 }
    setSel({ start: 0, end: 0 })
    const prev = v.text ?? ''
    const patch = { text: next }
    if (Array.isArray(v.styleRuns)) patch.styleRuns = shiftRuns(v.styleRuns, prev, next)
    if (Array.isArray(v.colorRuns) && v.colorRuns.length > 0) patch.colorRuns = shiftRuns(v.colorRuns, prev, next)
    onChange(patch)
  }

  function insertEmoji(emoji) {
    const ta = taRef.current
    const text = v.text ?? ''
    const start = ta?.selectionStart ?? text.length
    const end = ta?.selectionEnd ?? text.length
    changeText(text.slice(0, start) + emoji + text.slice(end))
    requestAnimationFrame(() => {
      if (!ta) return
      ta.focus()
      const pos = start + emoji.length
      ta.setSelectionRange(pos, pos)
    })
  }

  // Toolbar button, with a pressed state for B/U.
  function toolBtn(active) {
    return `h-9 min-w-9 rounded-lg border px-2.5 text-sm max-md:h-11 max-md:min-w-11 ${active
      ? 'border-un1t-text bg-un1t-control-hover text-un1t-text'
      : 'border-un1t-border text-un1t-text hover:bg-un1t-control'}`
  }
  const caption = 'mb-1 block text-sm text-un1t-subtle'

  return (
    <div className={ZONE_PANEL}>
      <h3 className="text-base font-semibold text-un1t-text">{zone.label}</h3>
      <textarea
        ref={taRef}
        aria-label={`Text for ${zone.label}`}
        value={v.text ?? ''}
        onChange={e => changeText(e.target.value)}
        onSelect={captureSelection}
        onMouseUp={captureSelection}
        onKeyUp={captureSelection}
        onBlur={captureSelection}
        rows={4}
        placeholder={zone.defaultText || 'Type the text for this zone…'}
        className={`${cls} resize-y`}
      />

      {/* Emoji palette — inserts at the caret. */}
      <div className="flex flex-wrap gap-0.5">
        {PUSH_EMOJIS.map(em => (
          <button
            key={em}
            type="button"
            onClick={() => insertEmoji(em)}
            title={`Insert ${em}`}
            className="h-8 w-8 rounded-lg text-lg leading-none hover:bg-un1t-control max-md:h-11 max-md:w-11"
          >
            {em}
          </button>
        ))}
      </div>

      {/* TV-STYLE.5 — per-selection / per-line style toolbar. Acts
          on the highlighted text, or the whole line under the caret
          when nothing is highlighted. */}
      <div role="group" aria-label={`Style the selection or line in ${zone.label}`} className="flex flex-wrap items-center gap-1.5">
        <button
          type="button" onMouseDown={captureSelection} onClick={() => stepSize(-1)}
          title="Smaller text" className={toolBtn(false)}
        >
          −
        </button>
        <button
          type="button" onMouseDown={captureSelection} onClick={() => stepSize(1)}
          title="Bigger text" className={toolBtn(false)}
        >
          +
        </button>
        <input
          type="color"
          value={selColor}
          onChange={e => setSelColor(e.target.value)}
          title="Pick a colour, then Apply"
          className="h-9 w-10 cursor-pointer rounded-lg border border-un1t-border bg-un1t-bg p-1 max-md:h-11 max-md:w-11"
        />
        <button
          type="button" onMouseDown={captureSelection} onClick={paintColor}
          title="Colour the selection / line" className={toolBtn(false)}
        >
          Apply
        </button>
        <button
          type="button" onMouseDown={captureSelection} onClick={() => toggleProp('bold')}
          title="Bold" aria-pressed={targetStyle.bold === true}
          className={`${toolBtn(targetStyle.bold === true)} font-bold`}
        >
          B
        </button>
        <button
          type="button" onMouseDown={captureSelection} onClick={() => toggleProp('underline')}
          title="Underline" aria-pressed={targetStyle.underline === true}
          className={`${toolBtn(targetStyle.underline === true)} underline`}
        >
          U
        </button>
        <button
          type="button" onMouseDown={captureSelection} onClick={clearStyles}
          title="Remove all styling from the selection / line" className={toolBtn(false)}
        >
          Clear
        </button>
      </div>
      <p className={`text-sm ${selNote ? 'font-medium text-tone-apricot-ink' : 'text-un1t-subtle'}`}>
        {selNote || 'Highlight words to style just them, or click into a line to style that whole line.'}
      </p>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className={caption}>Size</span>
          <input
            type="number" min={2} max={40} step={0.5}
            value={v.fontSize ?? 6}
            onChange={e => {
              const n = Number(e.target.value)
              onChange({ fontSize: Number.isFinite(n) ? Math.min(40, Math.max(2, n)) : 6 })
            }}
            className={cls}
          />
        </label>
        <label className="block">
          <span className={caption}>Line spacing</span>
          <input
            type="number" min={0.8} max={3} step={0.05}
            value={v.lineHeight ?? 1.15}
            onChange={e => {
              const n = Number(e.target.value)
              onChange({ lineHeight: Number.isFinite(n) ? Math.min(3, Math.max(0.8, n)) : 1.15 })
            }}
            className={cls}
          />
        </label>
        <label className="block">
          <span className={caption}>Weight</span>
          <select value={v.fontWeight ?? 700} onChange={e => onChange({ fontWeight: Number(e.target.value) })} className={cls}>
            {PUSH_FONT_WEIGHTS.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className={caption}>Align</span>
          <select value={v.align ?? 'center'} onChange={e => onChange({ align: e.target.value })} className={cls}>
            <option value="left">Left</option>
            <option value="center">Centre</option>
            <option value="right">Right</option>
          </select>
        </label>
        <label className="block">
          <span className={caption}>Vertical</span>
          <select value={v.vAlign ?? 'middle'} onChange={e => onChange({ vAlign: e.target.value })} className={cls}>
            <option value="top">Top</option>
            <option value="middle">Middle</option>
            <option value="bottom">Bottom</option>
          </select>
        </label>
        <label className="block">
          <span className={caption}>Base colour</span>
          <input
            type="color"
            value={v.color ?? '#FFFFFF'}
            onChange={e => onChange({ color: e.target.value })}
            className={COLOUR_INPUT}
          />
        </label>
        <label className="flex min-h-[44px] items-center gap-2.5 text-sm text-un1t-text">
          <input type="checkbox" className="h-5 w-5 shrink-0 accent-un1t-accent" checked={!!v.uppercase} onChange={e => onChange({ uppercase: e.target.checked })} />
          All capitals
        </label>
      </div>
    </div>
  )
}
