'use client'

// CMD-K.1 — global command palette. ⌘K / Ctrl-K anywhere opens a
// search-and-jump modal: find any contact, navigate to any permitted
// destination, or quick-create. Mounted once in AppShell so it's
// available on every authed page. Pure logic + the command lists live
// in @/lib/command-palette (unit-tested); this shell is the keyboard +
// DOM + data-fetch wiring.

import { useRouter } from 'next/navigation'
import { useState, useEffect, useRef } from 'react'
import { Search, X } from 'lucide-react'
import clsx from 'clsx'
import { Button } from '@/components/ui'
import { hasPermission } from '@/lib/permissions'
import {
  JUMP_COMMANDS,
  CREATE_COMMANDS,
  visibleCommands,
  commandSublabel,
  sanitizeSearchTerm,
  MIN_CONTACT_SEARCH_LEN,
  addRecent,
  sanitizeRecents,
} from '@/lib/command-palette'

const RECENTS_KEY = 'un1t:cmdk:recents'

// The words at the end of a row. Actions need none: their heading says it.
const TYPE_LABEL = { contact: 'Contact', staff: 'Team', event: 'Event', go: 'Page' }

export default function CommandPalette({ user }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [entities, setEntities] = useState([])
  const [recents, setRecents] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef(null)

  const locId = user?.activeLocation?.id
  const hasPerm = (key) => hasPermission(user, key)

  // Global ⌘K / Ctrl-K toggle. Registered once; preventDefault so the
  // browser's own ⌘K (address-bar search in some browsers) doesn't fire.
  useEffect(() => {
    function onKey(e) {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    // FEAT-LAUNCH.1 — a visible trigger (e.g. the sidebar search button)
    // dispatches this so operators who don't know the ⌘K shortcut can open it.
    // The phone bar sends the second name.
    function onOpenEvent() { setOpen(true) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('open-command-palette', onOpenEvent)
    window.addEventListener('un1t:open-search', onOpenEvent)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('open-command-palette', onOpenEvent)
      window.removeEventListener('un1t:open-search', onOpenEvent)
    }
  }, [])

  // Focus the input + reset transient state whenever the palette opens.
  useEffect(() => {
    if (open) {
      setQuery('')
      setEntities([])
      setActiveIndex(0)
      // Load recents from localStorage (sanitised against corrupt/legacy data).
      try {
        setRecents(sanitizeRecents(JSON.parse(localStorage.getItem(RECENTS_KEY) || '[]')))
      } catch { setRecents([]) }
      // focus after paint so the element exists
      const t = setTimeout(() => inputRef.current?.focus(), 0)
      return () => clearTimeout(t)
    }
  }, [open])

  // Reset the highlighted row whenever the query changes.
  useEffect(() => { setActiveIndex(0) }, [query])

  // Debounced multi-entity search via the launcher endpoint (contacts + staff
  // + events). Server-side because profiles has no client grant, and so all
  // per-entity permission + tenant scoping is enforced in one guarded place.
  useEffect(() => {
    if (!open) return
    const term = sanitizeSearchTerm(query)
    setSearchFailed(false)
    if (term.length < MIN_CONTACT_SEARCH_LEN || !locId) { setEntities([]); setSearching(false); return }
    let cancelled = false
    setSearching(true)
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/launcher/search?q=${encodeURIComponent(term)}`)
        const data = await res.json().catch(() => ({}))
        const ok = res.ok && data.success && Array.isArray(data.results)
        if (!cancelled) { setEntities(ok ? data.results : []); setSearchFailed(!ok) }
      } catch {
        if (!cancelled) { setEntities([]); setSearchFailed(true) }
      } finally {
        if (!cancelled) setSearching(false)
      }
    }, 180)
    return () => { cancelled = true; clearTimeout(t) }
  }, [query, open, locId])

  if (!open) return null

  // Build the combined, ordered result list. Create + nav are permission
  // + query filtered via the pure helper; contacts come from the search.
  // PALETTE.1 — `user` answers the role / master / org-admin gates; with no
  // user those commands are hidden (commandAllowed fails closed).
  const createResults = visibleCommands(CREATE_COMMANDS, query, hasPerm, user)
  const navResults = visibleCommands(JUMP_COMMANDS, query, hasPerm, user)
  // Recents show only on an empty query (the "where was I" browse state); when
  // shown, dedupe them out of the nav/create lists so nothing appears twice.
  const showRecents = !query.trim()
  const recentResults = showRecents
    ? recents.map((r) => ({ key: `recent:${r.href}`, type: r.type || 'go', recent: true, label: r.label, href: r.href }))
    : []
  const recentHrefs = new Set(recentResults.map((r) => r.href))
  // Entity results come pre-shaped from /api/launcher/search (contact/staff/event).
  const found = entities.filter((e) => !recentHrefs.has(e.href))
  // The order decides what Enter opens before anyone presses an arrow, so
  // pages and actions stay ahead of people: "mail" matches every gmail address.
  const groups = [
    { name: 'Recent', rows: recentResults },
    { name: 'Start something', rows: createResults.filter((c) => !recentHrefs.has(c.href)).map((c) => ({ key: `create:${c.id}`, type: 'create', label: c.label, href: c.href })) },
    { name: 'Pages', rows: navResults.filter((c) => !recentHrefs.has(c.href)).map((c) => ({ key: `nav:${c.id}`, type: 'go', label: c.label, sublabel: commandSublabel(c), href: c.href })) },
    { name: 'People', rows: found.filter((e) => e.type !== 'event') },
    { name: 'Events', rows: found.filter((e) => e.type === 'event') },
  ].filter((g) => g.rows.length)
  const results = groups.flatMap((g) => g.rows)

  function close() { setOpen(false) }

  function exec(item) {
    if (!item) return
    close()
    // Record the jump so it surfaces under "Recent" next time.
    if (item.href) {
      try {
        const next = addRecent(recents, { label: item.label, href: item.href, type: ['contact', 'staff', 'event'].includes(item.type) ? item.type : 'go' })
        setRecents(next)
        localStorage.setItem(RECENTS_KEY, JSON.stringify(next))
      } catch { /* localStorage unavailable — recents are best-effort */ }
    }
    router.push(item.href)
  }

  function onKeyDown(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (results.length ? (i + 1) % results.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (results.length ? (i - 1 + results.length) % results.length : 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      exec(results[activeIndex])
    }
  }

  const studio = user?.activeLocation?.name

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 md:px-5 md:pb-5 md:pt-[84px] green:bg-un1t-menu/55"
      onClick={close}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }}
      role="dialog"
      aria-modal="true"
      aria-label="Search"
    >
      {/* On a phone the panel is the whole screen, with its own heading. */}
      <div
        className="flex h-full w-full flex-col overflow-hidden bg-un1t-bg pt-[env(safe-area-inset-top)] text-un1t-text md:h-auto md:max-h-full md:max-w-[640px] md:rounded-xl md:pt-0 md:shadow-2xl green:md:rounded-[18px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between pl-4 pr-1.5 pt-2 md:hidden">
          <h2 className="text-[26px] font-bold leading-tight">Search</h2>
          <Button variant="ghost" className="!min-h-[44px] !text-un1t-accent" onClick={close}>Close</Button>
        </div>
        <div className="mx-4 mb-1 mt-2 flex min-h-[50px] shrink-0 items-center gap-3 rounded-xl border-2 border-un1t-accent pl-3.5 pr-1 md:m-0 md:min-h-[64px] md:rounded-none md:border-0 md:border-b md:border-un1t-border md:pl-5 md:pr-2.5">
          <Search size={22} strokeWidth={1.75} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Search"
            placeholder="Find a person, event or page"
            className="min-w-0 flex-1 bg-transparent py-2 text-[17px] text-un1t-text placeholder:text-un1t-subtle focus:outline-none md:text-[19px]"
          />
          {query && (
            <Button
              variant="ghost" size="icon" aria-label="Clear" className="!h-11 !w-11 shrink-0 md:!hidden"
              onClick={() => { setQuery(''); inputRef.current?.focus() }}
            >
              <X size={20} aria-hidden="true" />
            </Button>
          )}
          <Button variant="ghost" size="icon" aria-label="Close search" className="!hidden !h-11 !w-11 shrink-0 md:!inline-flex" onClick={close}>
            <X size={20} aria-hidden="true" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-3 md:max-h-[500px] md:px-2.5 md:pt-2">
          {searchFailed && (
            <p role="alert" className="mx-4 mt-3 rounded-lg bg-tone-rose px-3 py-2 text-sm font-medium text-tone-rose-ink md:mx-2.5">
              People and events could not be searched. Check your connection, then type again.
            </p>
          )}
          {results.length === 0 ? (
            !searchFailed && (
              <div className="px-5 py-11 text-center" role="status">
                {searching ? (
                  <span className="text-un1t-subtle">Searching…</span>
                ) : (
                  <>
                    <div className="text-xl font-bold [overflow-wrap:anywhere]">Nothing matches “{query.trim()}”</div>
                    <div className="mt-1 text-un1t-subtle">Check the spelling, or switch studio and look again.</div>
                  </>
                )}
              </div>
            )
          ) : (
            groups.map((g) => (
              <section key={g.name} aria-label={g.name}>
                <h3 className="px-4 pb-2 pt-[18px] text-[15px] font-semibold text-un1t-subtle md:px-2.5 md:pb-1 md:pt-3 md:text-sm">{g.name}</h3>
                {g.rows.map((r) => {
                  const i = results.indexOf(r)
                  return (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => exec(r)}
                      onMouseEnter={() => setActiveIndex(i)}
                      className={clsx(
                        'flex min-h-[60px] w-full items-center gap-3 border-t border-un1t-border px-4 py-1.5 text-left text-base',
                        'md:min-h-[48px] md:rounded-[10px] md:border-t-0 md:px-2.5 md:py-[5px]',
                        i === activeIndex && 'md:bg-un1t-border/40 green:md:bg-un1t-selected',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{r.label}</span>
                        {r.sublabel ? <span className="block truncate text-sm text-un1t-subtle">{r.sublabel}</span> : null}
                      </span>
                      {/* A heading already says "Pages" or "Events"; Recent and People are mixed. */}
                      {(r.recent || r.type === 'contact' || r.type === 'staff') && (
                        <span className="shrink-0 text-sm text-un1t-subtle">{TYPE_LABEL[r.type]}</span>
                      )}
                    </button>
                  )
                })}
              </section>
            ))
          )}
        </div>

        <div className="flex shrink-0 flex-wrap justify-between gap-x-5 gap-y-1 bg-un1t-surface px-4 py-[11px] text-sm text-un1t-subtle max-md:pb-[calc(11px+env(safe-area-inset-bottom))] md:px-5">
          <span>{studio ? `People and events at ${studio}` : 'People and events at the studio you are in'}</span>
          <span className="hidden md:inline">Arrow keys to move, Enter to open, Esc to close</span>
        </div>
      </div>
    </div>
  )
}
