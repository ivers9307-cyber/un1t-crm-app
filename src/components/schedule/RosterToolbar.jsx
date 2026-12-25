// src/components/schedule/RosterToolbar.jsx
'use client'

// ROSTERLOOK.1 — the roster's ONE toolbar row.
//
// Was: an H2 + subtitle, EIGHT buttons wrapping onto two rows, then a separate
// week navigator with the publish chip under it: about 200px before the first
// banner. Now: [prev  period  next  Today  chip]   [My|All  Week|Month  Days|Coaches  More  Publish].
//
// Everything is still here and still gated as before; rosterToolbarModel
// (src/lib/roster-card-model.js) is where the gating is written down and
// tested. This component lays the model out and calls the handlers it is given.
// It owns NO roster state.
//
// The publish-state chip is a SLOT (`statusChip`). Its JSX stays in
// ScheduleCalendar.jsx because CHANGELOG.1 opens its "changes since publish"
// drawer from it; this row only gives it a stable place to sit.
//
// WRAPPING (CAL-UI-LOW.1 still applies): the row and both groups are
// flex-wrap, every control is whitespace-nowrap so a wrap falls BETWEEN
// controls, and Publish is the last child so on a phone it drops to its own
// line instead of leaving the screen. Toggle icons hide below `sm` to let both
// toggles and More share one 358px line. None of that is provable in jsdom.
// In select mode More reads "More · selecting (3)" (about 150px): it no longer
// shares that line, it takes the next one, and Publish (about 85px) sits
// beside it or under it. Every control is a nowrap flex item narrower than the
// 358px content box inside a flex-wrap group, so none can leave the screen.
// GRID.1 added a third toggle for managers in week view: at 390px the actions
// group now takes two lines before Publish; still every control is a nowrap
// flex item narrower than the content box (browser check in the GRID.1 PR).

import Link from 'next/link'
import { ChevronLeft, ChevronRight, Send, Users, User, CalendarDays, CalendarRange, CalendarOff, Check, Copy, Settings, Columns3, Rows3, UserCheck } from 'lucide-react'
import { Button, buttonClasses } from '@/components/ui'
import MoreMenu from './MoreMenu'
import { ROW_ICON, SWITCH, switchButton, TOUCH } from './rota-styles'

const MORE_ICONS = { 'time-off': CalendarOff, select: Check, 'copy-week': Copy, 'copy-month': Copy, 'class-coaches': UserCheck, templates: Settings }

export default function RosterToolbar({
  viewType, periodLabel, onPrev, onNext, onToday, statusChip,
  viewMode, onViewMode, onViewType,
  model, onSelectToggle, onCopyWeek, onCopyMonth, onClassCoaches, onPublish, publishing,
  layout = 'days', onLayout,
}) {
  const period = viewType === 'month' ? 'month' : 'week'
  // Menu key → the handler ScheduleCalendar has always had for that action.
  const HANDLERS = { select: onSelectToggle, 'copy-week': onCopyWeek, 'copy-month': onCopyMonth, 'class-coaches': onClassCoaches }

  return (
    <div data-testid="schedule-toolbar" className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div data-testid="schedule-toolbar-nav" className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5">
        <Button variant="secondary" size="icon" icon={ChevronLeft} onClick={onPrev} aria-label={`Previous ${period}`} className={ROW_ICON} />
        <span className="whitespace-nowrap px-1.5 text-base font-bold tabular-nums text-un1t-text sm:text-lg">{periodLabel}</span>
        <Button variant="secondary" size="icon" icon={ChevronRight} onClick={onNext} aria-label={`Next ${period}`} className={ROW_ICON} />
        <Button variant="ghost" size="sm" onClick={onToday} className={TOUCH}>Today</Button>
        {/* whitespace-nowrap lives on the SLOT, so it holds whatever element the
            chip is (CHANGELOG.1: a button when published, a span otherwise).
            `relative` anchors the chip's sr-only "Week status:" span. */}
        {statusChip && <span className="relative ml-1 inline-flex whitespace-nowrap">{statusChip}</span>}
      </div>

      <div data-testid="schedule-toolbar-actions" className="relative flex flex-wrap items-center gap-2">
        <div className={SWITCH}>
          <button type="button" aria-pressed={viewMode === 'my'} onClick={() => onViewMode('my')} className={switchButton(viewMode === 'my')}>
            <User size={14} className="hidden sm:inline" aria-hidden="true" /> My shifts
          </button>
          <button type="button" aria-pressed={viewMode === 'all'} onClick={() => onViewMode('all')} className={switchButton(viewMode === 'all')}>
            <Users size={14} className="hidden sm:inline" aria-hidden="true" /> All staff
          </button>
        </div>

        <div className={SWITCH}>
          <button type="button" aria-pressed={viewType === 'week'} onClick={() => onViewType('week')} className={switchButton(viewType === 'week')}>
            <CalendarDays size={14} className="hidden sm:inline" aria-hidden="true" /> Week
          </button>
          <button type="button" aria-pressed={viewType === 'month'} onClick={() => onViewType('month')} className={switchButton(viewType === 'month')}>
            <CalendarRange size={14} className="hidden sm:inline" aria-hidden="true" /> Month
          </button>
        </div>

        {/* GRID.1 — Days (the day-column cards) | Coaches (the coach-by-day
            grid). A manager in week view only (model.showLayoutToggle). Same
            segmented style and wrapping rules as the two toggles before it. */}
        {model.showLayoutToggle && (
          <div className={SWITCH} role="group" aria-label="Roster layout">
            <button type="button" aria-pressed={layout !== 'coaches'} onClick={() => onLayout?.('days')} className={switchButton(layout !== 'coaches')}>
              <Columns3 size={14} className="hidden sm:inline" aria-hidden="true" /> Days
            </button>
            <button type="button" aria-pressed={layout === 'coaches'} onClick={() => onLayout?.('coaches')} className={switchButton(layout === 'coaches')}>
              <Rows3 size={14} className="hidden sm:inline" aria-hidden="true" /> Coaches
            </button>
          </div>
        )}

        {model.timeOffInline && (
          <Link
            href="/schedule/time-off"
            className={buttonClasses({ variant: 'secondary', size: 'sm', className: `whitespace-nowrap ${TOUCH}` })}
          >
            <CalendarOff size={14} aria-hidden="true" /> Time off
          </Link>
        )}

        {model.moreItems.length > 0 && (
          <MoreMenu
            items={model.moreItems}
            icons={MORE_ICONS}
            label={model.moreLabel}
            active={model.moreActive}
            onSelect={(key) => HANDLERS[key]?.()}
          />
        )}

        {model.showPublish && (
          <Button size="sm" icon={Send} onClick={onPublish} disabled={publishing} className={`whitespace-nowrap ${TOUCH}`}>
            {publishing ? 'Publishing...' : 'Publish'}
          </Button>
        )}
      </div>
    </div>
  )
}
