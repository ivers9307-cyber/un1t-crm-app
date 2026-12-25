'use client'

// GRID.1 — the manager's coach-by-day grid: Schedule → Week → Coaches.
//
// An ADDITIONAL layout, not a replacement: the day-column cards stay the
// default (the ROSTER LOOK decision). One row per coach at this studio, then
// three numbers (the week's hours across every studio of the organisation,
// the contract for employees, and the admin balance = contract − class −
// placed admin, program default 4), then seven day columns. The numbers sit
// next to the name so they are on screen without scrolling. Hours only:
// nothing here is, or can be turned into, pay.
//
// A shift at this studio is a button that opens the same block dialog a day
// card opens (in select mode it toggles selection, as a card does: the
// calendar decides, in onOpenBlock). A shift at another studio is a muted
// marker, not a control: that studio's dialog is not this screen's to open.
// No drag-and-drop (GRID.1 plan, review notes).
// GRIDEDIT.1 — the grid is no longer read-only: with `onAddShift`, each day
// cell of a coach on this studio's team has an "Add" button, and the calendar
// offers that day's shifts to put them on (gridAddOptions). Not in select
// mode, where a click means "select".
//
// Every decision is in src/lib/roster-grid-model.js (pure, tested). This file
// lays it out. 🔴 jsdom cannot see layout: the sticky first column, the
// horizontal scroller and the 1280/390 widths are browser checks (PR body).
//   - The scroller is `relative overflow-x-auto` for the week grid's reason
//     (ROSTERLOOK.1): it must be the containing block of every sr-only span,
//     or they stretch the DOCUMENT sideways on a phone.
//   - `border-separate border-spacing-0`, not `border-collapse`: a sticky cell
//     in a collapsed-border table loses its borders while it scrolls.
//   - Sticky cells carry their own background, or the day columns show
//     through them as they scroll underneath.

import { useState } from 'react'
import { CalendarOff, CalendarX } from 'lucide-react'
import { hoursMinutesLabel, MAX_WEEK_HOURS, MIN_REST_HOURS } from '@shared/working-time'
import { adminBalanceLabel, restGapTitle, untimedLabel, GRID_COPY } from '@/lib/roster-grid-model'
import { indexByDate } from '@/lib/bank-holidays'
import { EmptyState, Loading, Tag } from '@/components/ui'
import DayStrip from './DayStrip'
import { DAY_LABELS } from './rota-days'
import { BLOCK, FOCUS, HATCHED } from './rota-styles'
import ScheduleErrorBanner from './ScheduleErrorBanner'

const TONE = {
  to_place: 'text-un1t-text',
  met: 'text-tone-mint-ink',
  over: 'text-tone-apricot-ink font-semibold',
  none: 'text-un1t-subtle',
}
const HEAD = 'sticky top-0 z-10 border-b border-un1t-border bg-un1t-bg px-2 py-2 text-sm font-semibold text-un1t-subtle whitespace-nowrap'
const CELL = 'border-b border-un1t-border px-2 py-2 align-top'
const NOTE = 'mb-3 rounded-xl bg-tone-apricot px-4 py-2.5 text-sm text-tone-apricot-ink'
const hoursOrZero = (m) => (m > 0 ? hoursMinutesLabel(m) : '0h')

export default function RosterGrid({
  model, loading = false, error = null, onRetry, onOpenBlock, canOpenBlock = () => true,
  selectMode = false, selectedBlockIds = null, onlyProfileId = null, holidays = [],
  leaveMissing = false, availabilityMissing = false, onAddShift = null,
  uncovered = [], phoneDay = null, onPhoneDay = null,
}) {
  // Phone only: the strip's first choice shows the hours instead of a day.
  const [phoneHours, setPhoneHours] = useState(false)
  // A stale model is a grid for another week (GRID.1 review 2): not this
  // week's answer, so it is shown exactly as "not loaded yet".
  if (!model || model.stale) {
    if (error) return <ScheduleErrorBanner title="Could not load the coach grid" message={error} onRetry={onRetry} busy={loading} />
    return (
      <div data-testid="roster-grid-loading">
        {loading ? <Loading label="Loading coaches…" /> : <EmptyState title="Nothing to show for this week." />}
      </div>
    )
  }
  const rows = onlyProfileId ? model.rows.filter((r) => r.profile_id === onlyProfileId) : model.rows
  const holidayByDate = indexByDate(holidays)
  const selected = selectedBlockIds instanceof Set ? selectedBlockIds : new Set()
  const hours = phoneHours ? '' : 'max-md:hidden'
  const onPhone = (date) => (!phoneHours && date === phoneDay ? '' : 'max-md:hidden')
  const uncoveredOn = (date) => uncovered.filter((u) => u.date === date)

  return (
    <section data-testid="roster-grid" aria-label="Coaches by day">
      {error && (
        <ScheduleErrorBanner
          title="Could not refresh the coach grid"
          message={`${error} Showing the last grid that loaded.`}
          onRetry={onRetry}
          busy={loading}
        />
      )}
      {!model.checked && <p className={NOTE}>{GRID_COPY.crossStudioUnchecked}</p>}
      {leaveMissing && <p className={NOTE}>{GRID_COPY.leaveMissing}</p>}
      {availabilityMissing && <p className={NOTE}>{GRID_COPY.availabilityMissing}</p>}

      {phoneDay && (
        <DayStrip
          days={model.days.map((date) => ({
            date,
            spoken: new Date(`${date}T00:00:00`).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long' }),
            status: uncoveredOn(date).length ? { tone: 'empty', srLabel: `${uncoveredOn(date).length} with no coach` } : null,
          }))}
          selected={phoneDay}
          onSelect={(date) => { setPhoneHours(false); onPhoneDay?.(date) }}
          before={{ label: 'Hours', on: phoneHours, onClick: () => setPhoneHours(true) }}
        />
      )}

      <div data-testid="roster-grid-scroller" className="relative overflow-x-auto max-md:overflow-visible md:max-h-[calc(100dvh-6rem)]">
        <table className="w-full border-separate border-spacing-0 text-sm md:min-w-[1150px]">
          <thead>
            <tr className="text-left">
              <th scope="col" data-testid="roster-grid-corner" className={`${HEAD} left-0 !z-20 min-w-[7rem] border-r`}>Coach</th>
              <th scope="col" className={`${HEAD} text-right ${hours}`}>Week</th>
              <th scope="col" className={`${HEAD} text-right ${hours}`}>Contract</th>
              <th scope="col" className={`${HEAD} !whitespace-normal border-r text-right ${hours}`}>Admin balance</th>
              {model.days.map((date, i) => {
                const holiday = holidayByDate.get(date)
                return (
                  <th key={date} scope="col" className={`${HEAD} min-w-[7rem] ${onPhone(date)}`} title={holiday?.name || undefined}>
                    {DAY_LABELS[i]} {Number(date.slice(8, 10))}
                    {holiday && <span className="ml-1 font-normal text-tone-apricot-ink">· {holiday.name || 'Bank holiday'}</span>}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {uncovered.length > 0 && (
              <tr data-testid="roster-grid-uncovered">
                <th scope="row" className={`${CELL} sticky left-0 z-[5] min-w-[7rem] border-r bg-un1t-bg text-left font-semibold text-tone-rose-ink`}>No coach yet</th>
                <td className={`${CELL} ${hours}`} /><td className={`${CELL} ${hours}`} /><td className={`${CELL} border-r ${hours}`} />
                {model.days.map((date) => (
                  <td key={date} className={`${CELL} min-w-[7rem] ${onPhone(date)}`}>
                    <div className="flex flex-col gap-1">
                      {uncoveredOn(date).map((u) => (
                        <button
                          key={u.block_id}
                          type="button"
                          aria-pressed={selectMode ? selected.has(u.block_id) : undefined}
                          onClick={() => onOpenBlock?.(u.block_id)}
                          title={`${u.name}, ${u.time} (needs coach)`}
                          className={`min-h-[44px] w-full rounded-lg border border-dashed border-tone-rose-ink bg-tone-rose px-1.5 py-1 text-left ${FOCUS} ${selectMode && selected.has(u.block_id) ? 'ring-2 ring-un1t-accent' : ''}`}
                        >
                          <span className="block whitespace-nowrap text-xs font-bold tabular-nums tracking-tight text-un1t-text">{u.time}</span>
                          <span className="line-clamp-2 break-words text-xs text-un1t-subtle">{u.name}</span>
                          <span className="block text-xs font-semibold text-tone-rose-ink">Needs coach</span>
                        </button>
                      ))}
                    </div>
                  </td>
                ))}
              </tr>
            )}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={11} className={`${CELL} py-10 text-center text-un1t-subtle`}>{onlyProfileId ? GRID_COPY.noRowsMine : GRID_COPY.noRows}</td>
              </tr>
            ) : rows.map((row) => (
              <GridRow
                key={row.profile_id}
                row={row}
                onOpenBlock={onOpenBlock}
                canOpenBlock={canOpenBlock}
                selectMode={selectMode}
                selected={selected}
                onAddShift={onAddShift}
                hours={hours}
                onPhone={onPhone}
              />
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-xs text-un1t-subtle">
        {model.contractVisible === false ? GRID_COPY.legendContractHidden : GRID_COPY.legend} Flags (employees): over {MAX_WEEK_HOURS} hours in a week, under {MIN_REST_HOURS} hours between working days.
        {model.untimed > 0 && ` ${untimedLabel(model.untimed)}.`}
      </p>
    </section>
  )
}

function GridRow({ row, onOpenBlock, canOpenBlock, selectMode, selected, onAddShift, hours, onPhone }) {
  const balance = adminBalanceLabel(row)
  const shortestRest = row.restGaps.length ? Math.min(...row.restGaps.map((g) => g.rest_minutes)) : null
  return (
    <tr data-testid="roster-grid-row" data-profile-id={row.profile_id}>
      <th scope="row" className={`${CELL} sticky left-0 z-[5] min-w-[7rem] border-r bg-un1t-bg text-left font-semibold text-un1t-text`}>
        <div className="break-words" title={row.full_name}>{row.full_name}</div>
        {!row.member && <div className="text-xs font-normal text-un1t-subtle">Not on this studio’s team now</div>}
        {(row.longWeekMinutes !== null || shortestRest !== null) && (
          <div className="mt-1 flex flex-wrap gap-1 font-normal">
            {row.longWeekMinutes !== null && (
              <Tag
                data-testid="grid-long-week"
                title={`Over ${MAX_WEEK_HOURS} hours rostered this week, every studio counted`}
                tone="apricot"
              >
                {hoursMinutesLabel(row.longWeekMinutes)} week
              </Tag>
            )}
            {shortestRest !== null && (
              <Tag
                data-testid="grid-short-rest"
                title={row.restGaps.map(restGapTitle).join('; ')}
                tone="apricot"
              >
                {hoursMinutesLabel(shortestRest)} rest
              </Tag>
            )}
          </div>
        )}
      </th>
      <td data-testid="grid-week-total" className={`${CELL} whitespace-nowrap text-right tabular-nums ${hours}`}>
        <div className="font-medium text-un1t-text">{hoursOrZero(row.totals.minutes)}</div>
        {row.totals.elsewhere_minutes > 0 && (
          <div className="text-xs text-un1t-subtle">{hoursMinutesLabel(row.totals.elsewhere_minutes)} other studio</div>
        )}
        {row.totals.untimed > 0 && <div className="text-xs text-un1t-subtle">{untimedLabel(row.totals.untimed)}</div>}
      </td>
      <td
        data-testid="grid-contract"
        title={row.contractHidden ? GRID_COPY.contractHiddenTitle : undefined}
        className={`${CELL} whitespace-nowrap text-right tabular-nums text-un1t-text ${hours}`}
      >
        {row.contractHidden ? (
          <>
            <span aria-hidden="true" className="text-un1t-subtle">—</span>
            <span className="sr-only">hidden</span>
          </>
        ) : row.contractMinutes !== null ? hoursMinutesLabel(row.contractMinutes) : <span className="text-un1t-subtle">—</span>}
      </td>
      <td data-testid="grid-balance" title={balance.title || undefined} className={`${CELL} whitespace-nowrap border-r text-right tabular-nums ${hours}`}>
        <span aria-hidden="true" className={TONE[balance.tone] || TONE.none}>{balance.text}</span>
        <span className="sr-only">{balance.srText}</span>
      </td>
      {row.cells.map((cell, i) => (
        <GridCell
          key={cell.date}
          cell={cell}
          className={onPhone(cell.date)}
          addLabel={onAddShift && row.member && !selectMode ? `Add ${row.full_name} to a shift on ${DAY_LABELS[i]} ${Number(cell.date.slice(8, 10))}` : null}
          onAdd={() => onAddShift?.({ profileId: row.profile_id, name: row.full_name, date: cell.date, dayLabel: `${DAY_LABELS[i]} ${Number(cell.date.slice(8, 10))}` })}
          onOpenBlock={onOpenBlock}
          canOpenBlock={canOpenBlock}
          selectMode={selectMode}
          selected={selected}
        />
      ))}
    </tr>
  )
}

function GridCell({ cell, className, onOpenBlock, canOpenBlock, selectMode, selected, addLabel = null, onAdd }) {
  return (
    <td className={`${CELL} min-w-[7rem] ${className}`}>
      <div className="flex flex-col gap-1">
        {cell.leave && (
          <div data-testid="grid-leave" title={cell.leave.title} className="flex items-center gap-1.5 rounded-lg bg-tone-plum px-1.5 py-1 text-xs font-medium text-tone-plum-ink">
            <CalendarOff size={14} className="shrink-0" aria-hidden="true" />{cell.leave.label}
          </div>
        )}
        {cell.unavailable && (
          // The Days view's unavailability look (AVAIL.1b): dashed and
          // hatched, never filled: an absence must not read as a shift.
          <div
            data-testid="grid-unavailable"
            title={cell.unavailable.title}
            className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-medium ${HATCHED}`}
          >
            <CalendarX size={14} className="shrink-0" aria-hidden="true" />{cell.unavailable.text}
          </div>
        )}
        {cell.here.map((chip) => {
          const isSelected = selected.has(chip.block_id)
          const flag = chip.onLeave ? 'On leave' : chip.unavailable ? 'Unavailable' : null
          return (
            <button
              key={chip.key}
              type="button"
              data-testid="grid-shift"
              data-kind={chip.kind}
              disabled={!chip.block_id || !canOpenBlock(chip.block_id)}
              aria-pressed={selectMode ? isSelected : undefined}
              onClick={() => onOpenBlock?.(chip.block_id)}
              title={`${chip.name}, ${chip.time}${flag ? ` (${flag.toLowerCase()})` : ''}`}
              className={`min-h-[44px] w-full px-1.5 py-1 text-left transition-colors hover:border-un1t-accent disabled:opacity-60 ${FOCUS} ${
                flag ? 'rounded-lg border border-tone-apricot-ink/40 bg-tone-apricot'
                  : chip.kind === 'admin' ? 'rounded-lg border border-un1t-border bg-un1t-bg' : BLOCK
              } ${selectMode && isSelected ? 'ring-2 ring-un1t-accent' : ''}`}
            >
              <span className="block whitespace-nowrap text-xs font-bold tabular-nums tracking-tight text-un1t-text">{chip.time}</span>
              <span className="line-clamp-2 break-words text-xs text-un1t-subtle">{chip.kind === 'admin' ? 'Admin · ' : ''}{chip.name}</span>
              {flag && <span className="block text-xs font-semibold text-tone-apricot-ink">{flag}</span>}
            </button>
          )
        })}
        {cell.elsewhere.map((chip) => (
          <div
            key={chip.key}
            data-testid="grid-elsewhere"
            title={`${chip.location_name || 'Another studio'}: ${chip.name}, ${chip.time}`}
            className="relative rounded-lg border border-dashed border-un1t-border px-1.5 py-1 text-xs text-un1t-subtle"
          >
            <span className="sr-only">At another studio: </span>
            <span className="block whitespace-nowrap">{chip.time}</span>
            <span className="block truncate">{chip.location_name || 'Another studio'}</span>
          </div>
        ))}
        {addLabel && (
          <button
            type="button"
            data-testid="grid-add"
            onClick={onAdd}
            aria-label={addLabel}
            title={addLabel}
            className="w-full rounded-lg border border-dashed border-un1t-border px-1.5 py-1 text-left text-xs text-un1t-subtle hover:border-un1t-accent hover:text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent max-md:min-h-[44px]"
          >
            + Add
          </button>
        )}
      </div>
    </td>
  )
}
