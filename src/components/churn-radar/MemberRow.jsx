// One person on any of the churn lists: who, why, and what can be done.
import Link from 'next/link'
import { Button, Tag } from '@/components/ui'
import RadarOutreachButton from '@/components/RadarOutreachButton'

export function MemberRow({ id, name, tag, facts, reasons, end, children }) {
  return (
    <li className="py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/contacts/${id}`} className="inline-flex items-center text-sm font-semibold text-un1t-text hover:underline max-md:min-h-[44px] green:text-[15px]">{name}</Link>
            {tag}
          </div>
          <p className="text-sm text-un1t-subtle">{facts.filter(Boolean).join(' · ')}</p>
        </div>
        {end}
      </div>
      {reasons?.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
          {reasons.map((r) => (
            <li key={r.key} className="flex flex-wrap items-center gap-2 text-sm text-un1t-text">
              <Tag tone={r.severity === 'critical' ? 'rose' : 'apricot'}>{r.label}</Tag>
              {r.detail}
            </li>
          ))}
        </ul>
      )}
      <div className="-ml-3 mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-1">{children}</div>
    </li>
  )
}

const FIT = 'max-md:min-h-[44px]'

export function RowButton({ label, primary = false, ...rest }) {
  return <Button type="button" size="sm" variant={primary ? 'primary' : 'ghost'} className={primary ? `${FIT} ml-3` : FIT} {...rest}>{label}</Button>
}

/** The buttons every list shares; `show` says which of the others this list has. */
export function MemberActions({ m, busy, onAction, onRefresh, onDismiss, show = {} }) {
  const disabled = busy === m.contactId
  return (
    <>
      {show.remind && <RowButton primary label="Send payment reminder" disabled={disabled} onClick={() => onAction(m.contactId, 'payment_reminder')} />}
      <RowButton label="Mark contacted" disabled={disabled} onClick={() => onAction(m.contactId, 'contacted')} />
      <RadarOutreachButton
        contactName={m.name}
        disabled={disabled}
        busy={disabled}
        onSelect={(tpl) => onAction(m.contactId, 'outreach_sent', { template_name: tpl })}
      />
      {show.task && <RowButton label="Assign task" disabled={disabled} onClick={() => onAction(m.contactId, 'task_assigned')} />}
      {show.snooze && <RowButton label="Snooze" disabled={disabled} onClick={() => onAction(m.contactId, 'snoozed')} />}
      {onRefresh && (
        <RowButton label="Refresh from Glofox" title="Read this member again from Glofox now" disabled={disabled} onClick={() => onRefresh(m.contactId)} />
      )}
      <RowButton
        label="Not a member"
        title="Reclassify as not a paying member. This removes them from the radar for good."
        disabled={disabled}
        onClick={() => onDismiss(m)}
      />
    </>
  )
}
