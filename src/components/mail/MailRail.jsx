'use client'

// MAIL-RAIL.1 — the Mail surface's left rail.
//
// It replaces TWO things that used to sit along the top: the view pills
// (Inbox / Needs reply / Archived) and the account tab strip. Both are
// navigation between sets of the same mail, which is what a rail is for, and
// moving them off the top gives the list and the reading pane the full
// height. It is also where Gmail and Outlook put them, so there is nothing
// to learn.
//
// PRESENTATIONAL ONLY: every count is handed in and every click is handed
// back. It never fetches, so it can never disagree with the list about what
// is there.
//
// MAIL-ALLLOC.1 — the rail grows a HEAD: location tiles (All + one per
// readable studio), rendered only when `tiles` arrives with 2+ studios. A
// single-location caller passes no tiles and sees exactly the rail that was
// here before, byte for byte. Each studio tile carries its needs-reply count
// as an amber chip when > 0; a null count (digest in flight, or that studio
// unreachable) renders NO chip — an unknown must never dress up as 0.

import { Inbox, Clock, Archive, Send, ShieldAlert } from 'lucide-react'
import { MAIL_SCOPE_ALL } from './mail-digest'
import { Tag } from '@/components/ui'

// Every view has an icon. `sent` shipped without one (MAIL-SENT.1 added the
// view and this map never learnt it — an audit item MAIL-SPAM.1 closed while
// adding `spam`); MailRail.test pins the full set so the next view cannot
// repeat that.
const VIEW_ICONS = { inbox: Inbox, needs_reply: Clock, sent: Send, archived: Archive, spam: ShieldAlert }

// One row of choices over the list. Below 1024px it is a single strip that
// scrolls sideways, so folders, studios and accounts stay reachable without
// taking the list's height.
const pill = (active) => `inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm transition-colors max-md:h-11 ${
  active ? 'bg-un1t-text font-semibold text-un1t-bg green:bg-un1t-selected green:text-un1t-menu' : 'text-un1t-subtle hover:bg-un1t-control hover:text-un1t-text'
}`

/**
 * One location tile. `aria-pressed`, not `aria-current`, for the same reason
 * the account buttons below use it: the scope is a filter over the mail, and
 * the rail's single "where am I" answer stays the view.
 */
function LocationTile({ tile, active, onClick }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className={pill(active)}>
      <span className="max-w-[12rem] truncate">{tile.name}</span>
      {/* The chip is ALWAYS needs-reply, whatever view is active. Zero and
          unknown both render nothing: > 0 is the only number that is a call
          to action, and null must never masquerade as "nothing waiting". */}
      {typeof tile.count === 'number' && tile.count > 0 && (
        <Tag tone="apricot" className="tabular-nums">{tile.count}</Tag>
      )}
    </button>
  )
}

/**
 * ARIA-CURRENT IS SCOPED TO ONE THING HERE: THE VIEW. It is what the list is
 * actually showing, so "this is where you are" is right for it. The account
 * switcher is a filter over that view, so its buttons take `aria-pressed`: a
 * screen reader asking "where am I" should get one answer, not two.
 */
function RailButton({ current, pressed, icon: Icon, label, count, warn, onClick }) {
  const active = Boolean(current || pressed)
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={current ? 'true' : undefined}
      aria-pressed={pressed !== undefined ? pressed : undefined}
      className={pill(active)}
    >
      {Icon && <Icon size={15} className="shrink-0" aria-hidden="true" />}
      <span className="max-w-[12rem] truncate">{label}</span>
      {/* A zero is information ("nothing is waiting"), but an unknown count is
          not, and rendering it as 0 would claim nothing is waiting when we
          simply could not find out. */}
      {typeof count === 'number' && (
        <span
          className={`rounded-full px-1.5 text-xs tabular-nums ${
            warn && count > 0 ? 'bg-tone-apricot font-semibold text-tone-apricot-ink' : ''
          }`}
        >
          {count}
        </span>
      )}
    </button>
  )
}

function Group({ label, children, className = '' }) {
  return (
    <div className={`flex items-center gap-1 max-lg:shrink-0 lg:flex-wrap ${className}`}>
      {label && <p className="shrink-0 px-1 text-xs font-semibold text-un1t-subtle">{label}</p>}
      {children}
    </div>
  )
}

export default function MailRail({
  views, viewId, onView,
  mailboxes = [], mailboxId, onMailbox,
  locationLabel,
  // MAIL-ALLLOC.1 — the tile row: [{id, name, count}] with 'all' first, from
  // buildLocationTiles. Undefined/short for single-location callers, whose
  // rail must stay exactly as it was.
  tiles,
  scope,
  onScope,
}) {
  // One mailbox is not a choice — a switcher offering it is furniture that
  // only earns its place once there is something to switch between.
  const manyAccounts = mailboxes.length > 1
  // All + 2 studios is the floor; All + 1 studio is not a choice either.
  const manyLocations = Array.isArray(tiles) && tiles.length > 2
  const allMode = manyLocations && scope === MAIL_SCOPE_ALL

  return (
    <nav
      aria-label="Mail folders"
      className="flex min-w-0 flex-1 items-center gap-x-4 gap-y-1 max-lg:overflow-x-auto lg:flex-wrap"
    >
      {manyLocations ? (
        <Group label="Location" className="max-lg:order-2">
          {tiles.map(t => (
            <LocationTile
              key={t.id}
              tile={t}
              active={t.id === scope}
              onClick={() => onScope?.(t.id)}
            />
          ))}
        </Group>
      ) : locationLabel ? (
        <Group label={locationLabel} className="max-lg:hidden" />
      ) : null}

      <Group>
        {views.map(v => (
          <RailButton
            key={v.id}
            current={v.id === viewId}
            icon={VIEW_ICONS[v.id]}
            label={v.label}
            count={v.count}
            warn={v.id === 'needs_reply'}
            onClick={() => onView?.(v.id)}
          />
        ))}
      </Group>

      {/* The account filter exists ONLY when scoped to one studio: All mode
          never enumerates accounts. Where the choices would sit, a line says
          how to get them back. */}
      {allMode && (
        <p className="px-1 text-xs text-un1t-subtle max-lg:order-3 max-lg:shrink-0">
          Pick a studio to filter by account.
        </p>
      )}

      {!allMode && manyAccounts && (
        <Group label="Accounts" className="max-lg:order-3">
          <RailButton
            pressed={!mailboxId}
            label="All accounts"
            onClick={() => onMailbox?.(null)}
          />
          {mailboxes.map(m => (
            <RailButton
              key={m.id}
              pressed={m.id === mailboxId}
              label={m.label || m.address}
              onClick={() => onMailbox?.(m.id)}
            />
          ))}
        </Group>
      )}
    </nav>
  )
}
