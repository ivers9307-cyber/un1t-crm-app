// One active shift template: what it is on the left, its order and actions on
// the right (under the words on a phone).
import { Ban, ChevronDown, ChevronUp, Pencil, Trash2 } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'
import { coachRangeLabel, formatDays } from './template-format'

function Act({ label, name, ...rest }) {
  return <Button variant="ghost" size="icon" title={label} aria-label={name} className="max-md:h-11 max-md:w-11" {...rest} />
}

export default function TemplateRow({ template: t, first, last, busy, busyId, required, usual, onMove, onEdit, onDeactivate, onDelete }) {
  const daysLabel = formatDays(t.days_of_week)
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
      <div className="flex min-w-0 flex-[1_1_320px] items-stretch gap-3">
        <span className="w-1.5 shrink-0 rounded-full" style={{ backgroundColor: t.color }} aria-hidden="true" />
        <div className="min-w-0">
          <div className="break-words font-semibold text-un1t-text">{t.name}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm tabular-nums text-un1t-subtle">
            <span>{formatTime(t.start_time)} – {formatTime(t.end_time)}</span>
            {/* SHIFTTPL.1 — the minimum drives every understaffed flag in the
                estate, so it is on the row, not only in the editor. */}
            <span>{coachRangeLabel(t)}</span>
            {daysLabel && <span>{daysLabel}</span>}
            {t.role_label && <span>Default: {t.role_label}</span>}
            {/* A one-off is a deliberate choice, said as what it is, not as
                something missing. */}
            {!daysLabel && <Tag title="No weekdays set, so no shifts are generated. Add them by hand on the calendar.">One-off</Tag>}
            {t.kind === 'admin' && (
              <Tag title="Admin shift: no minimum, never flagged as a gap, outside the contractor budget. Hours still count.">Admin</Tag>
            )}
            {required.length > 0 && (
              <Tag tone="plum" title="Advisory: the coach picker flags anyone without a current record on the day. It never stops an assignment.">
                Requires {required.join(', ')}
              </Tag>
            )}
            {usual.length > 0 && (
              <Tag title="Put on new shifts each night, unless on leave, unable to work or already on another shift.">
                Usually {usual.join(', ')}
              </Tag>
            )}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Act label="Move up" name={`Move the ${t.name} template up`} icon={ChevronUp} onClick={() => onMove(t.id, -1)} disabled={busy || first} />
        <Act label="Move down" name={`Move the ${t.name} template down`} icon={ChevronDown} onClick={() => onMove(t.id, 1)} disabled={busy || last} />
        <Act label="Edit" name={`Edit the ${t.name} template`} icon={Pencil} onClick={() => onEdit(t)} />
        <Act label="Deactivate" name={`Deactivate the ${t.name} template`} icon={Ban} onClick={() => onDeactivate(t)} disabled={busyId === t.id} />
        <Act label="Delete permanently" name={`Delete the ${t.name} template permanently`} icon={Trash2} onClick={() => onDelete(t)} disabled={busyId === t.id} />
      </div>
    </li>
  )
}
