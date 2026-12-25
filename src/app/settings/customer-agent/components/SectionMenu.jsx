'use client'

// MIASETTINGS.2c — the Mia settings page's section menu: a list on the left
// from 768px up, a select above the content below that. Both drive the same
// section. It only changes what you see, so it sits outside the page's
// disabled <fieldset> and a read-only viewer can still move around (Review
// Focus 1). The foot links leave the page: Activity, Requests and the
// channel connections in the Integrations hub.
//   sections  [{ key, label }] in menu order
//   active    the open section's key
//   onSelect  (key) => void
//   links     [{ href, label }]
//   dirtySections  Set of section keys with unsaved changes (a dot on each)
//   counts    { [sectionKey]: number } shown after the label (not part of its name)
//   dirty     any unsaved change: the foot links then ask before leaving
//   onAsk     (go) => void: asks, and calls go() on a yes

import GuardedLink from './GuardedLink'
import { FULL } from './look'

export default function SectionMenu({ sections, active, onSelect, links = [], dirtySections = new Set(), dirty = false, onAsk, counts = {} }) {
  return (
    <nav aria-label="Customer agent settings" className="mb-6 md:sticky md:top-6 md:mb-0">
      <div className="md:hidden">
        <select aria-label="Section" value={active} onChange={(e) => onSelect(e.target.value)}
          className={FULL}>
          {sections.map((s) => <option key={s.key} value={s.key}>{s.label}{counts[s.key] != null ? ` (${counts[s.key]})` : ''}{dirtySections.has(s.key) ? ' (unsaved)' : ''}</option>)}
        </select>
      </div>
      <ul className="hidden space-y-1 md:block">
        {sections.map((s) => {
          const on = s.key === active
          return (
            <li key={s.key} className="relative">
              <button type="button" onClick={() => onSelect(s.key)} aria-current={on ? 'page' : undefined}
                className={`min-h-[38px] w-full rounded-lg py-1.5 pl-3 pr-12 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent green:rounded-[10px] green:text-[15px] ${on
                  ? 'bg-un1t-control font-semibold text-un1t-text green:bg-un1t-selected'
                  : 'text-un1t-subtle hover:bg-un1t-surface hover:text-un1t-text'}`}>
                {s.label}
              </button>
              {counts[s.key] != null && (
                <span aria-hidden="true"
                  className="pointer-events-none absolute right-7 top-1/2 -translate-y-1/2 text-sm tabular-nums text-un1t-subtle">
                  {counts[s.key]}
                </span>
              )}
              {/* Beside the button, not in it, so the item's name stays its label. */}
              {dirtySections.has(s.key) && (
                <span role="img" aria-label="Unsaved changes"
                  className="pointer-events-none absolute right-3 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-tone-apricot-ink" />
              )}
            </li>
          )
        })}
      </ul>
      {links.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-5 md:mt-4 md:block md:border-t md:border-un1t-border md:pt-3">
          {links.map((l) => (
            <li key={l.href}>
              <GuardedLink href={l.href} dirty={dirty} onAsk={onAsk}
                className="inline-flex min-h-[44px] items-center text-sm text-un1t-subtle underline decoration-un1t-muted/60 underline-offset-4 hover:text-un1t-text md:min-h-[34px] md:px-3">
                {l.label}
              </GuardedLink>
            </li>
          ))}
        </ul>
      )}
    </nav>
  )
}
