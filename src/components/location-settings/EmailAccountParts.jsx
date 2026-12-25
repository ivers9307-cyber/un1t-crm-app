// EMAIL-MAILBOX-ADMIN.1 — what the email accounts screen draws. The reads and
// saves stay in settings/EmailMailboxesCard.jsx.
import { AlertTriangle } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { formatBytes, quotaMessage } from '@/lib/email-attachment-quota'
import { HINT, ON_CARD, TOUCH } from '../staff-form/parts'

const ROLE_LABEL = {
  owner: 'Owner',
  manager: 'Manager',
  head_coach: 'Head coach',
  staff: 'Staff',
}

/**
 * MAILBOX-UNREACHABLE.1 — the banner that says an address cannot receive.
 *
 * The whole notice (headline, detail, remedy, chip word) is built SERVER-side
 * in src/lib/mail/mailbox-reachability.js and arrives on the mailbox row: that
 * module imports node:dns, so a client component cannot import it, and having
 * one author for the sentences is what stops this card and the integration
 * health pane describing the same mailbox two different ways.
 *
 * It renders nothing at all when there is nothing true to say — an address on
 * a domain that does deliver here, a connected account, or a DNS lookup that
 * could not be completed. A quiet mailbox is NEVER a reason for this to
 * appear; the verdict behind it never looks at volume (see that module's
 * header for why).
 */
export function ReachabilityNotice({ notice }) {
  if (!notice) return null
  const box = notice.tone === 'error' ? 'bg-tone-rose text-tone-rose-ink' : 'bg-tone-apricot text-tone-apricot-ink'
  return (
    <div className={`flex items-start gap-2 rounded-lg p-3 text-sm ${box}`}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1 break-words">
        <strong className="block">{notice.headline}</strong>
        <p>{notice.detail}</p>
        {notice.remedy && <p>{notice.remedy}</p>}
      </div>
    </div>
  )
}

function AccessTag({ access }) {
  if (access === 'implicit') return <Tag tone="plum">Always</Tag>
  // "Full access", not "Can read" — a grant is the whole job (read, reply,
  // compose from the address, archive). Operator-reported 2026-08-31: the
  // old wording implied a read-only tier this surface has never had, and
  // an owner went looking for the write toggle that doesn't exist.
  if (access === 'granted') return <Tag tone="mint">Full access</Tag>
  return <Tag tone="neutral">No access</Tag>
}

/** Who can work one account. `busyId` is the person being saved. */
export function AccessList({ people, busyId, onChange }) {
  if (people.length === 0) return <p className={HINT}>No staff are assigned to this studio yet.</p>
  return (
    <ul className="divide-y divide-un1t-border border-t border-un1t-border">
      {people.map((a) => {
        const name = a.full_name || a.email || 'Unnamed'
        const has = a.access === 'granted'
        return (
          <li key={a.profile_id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
            <div className="min-w-0 flex-[1_1_12rem]">
              <div className="break-words text-sm font-medium text-un1t-text">{name}</div>
              <div className={`break-all ${HINT}`}>
                {ROLE_LABEL[a.role] || a.role || 'No role'}
                {a.email && a.full_name ? ` · ${a.email}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <AccessTag access={a.access} />
              {/* No button for owners and masters, on purpose: see EmailMailboxesCard. */}
              {a.access !== 'implicit' && (
                <Button
                  type="button" size="sm" variant="secondary" className={ON_CARD} loading={busyId === a.profile_id}
                  aria-label={`${has ? 'Revoke' : 'Grant'} access for ${name}`}
                  onClick={() => onChange(a.profile_id, !has)}
                >
                  {has ? 'Revoke' : 'Grant'}
                </Button>
              )}
            </div>
            {a.access === 'implicit' && <p className={`basis-full ${HINT}`}>Owners and masters can work every account here</p>}
          </li>
        )
      })}
    </ul>
  )
}

// EMAIL-ATTACH.1 — the fill bar's colour and its word per level.
const LEVEL_STYLE = {
  ok: { bar: 'bg-un1t-accent', tone: 'neutral', word: null },
  warning: { bar: 'bg-tone-apricot-ink', tone: 'apricot', word: '80% full' },
  critical: { bar: 'bg-tone-apricot-ink', tone: 'apricot', word: '95% full' },
  full: { bar: 'bg-un1t-danger', tone: 'rose', word: 'Full' },
}

/**
 * One account's storage, with the release valve attached.
 *
 * The valve is ALWAYS offered once there is anything to reclaim, not only at
 * 100%. An operator who can see the bar filling should be able to act on it
 * before the mailbox stops keeping files, and a control that appears only in
 * the failure state is a control nobody has ever used before they need it.
 */
export function StorageRow({ row, onPrune, busy }) {
  const style = LEVEL_STYLE[row.level] || LEVEL_STYLE.ok
  const message = quotaMessage(row)
  const name = row.mailbox_id
    ? (row.label || row.address)
    : 'Unfiled (accounts that were removed)'

  return (
    <li className="space-y-2 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 break-words text-sm font-semibold text-un1t-text">{name}</span>
        <span className={`flex items-center gap-2 tabular-nums ${HINT}`}>
          {formatBytes(row.bytes_used)} of {formatBytes(row.quota_bytes)}
          {style.word && <Tag tone={style.tone}>{style.word}</Tag>}
        </span>
      </div>

      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-un1t-border"
        role="progressbar"
        aria-valuenow={row.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${name} storage used`}
      >
        <div className={`h-full ${style.bar}`} style={{ width: `${row.percent}%` }} />
      </div>

      {message && <p className={HINT}>{message}</p>}

      {row.bytes_used > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            type="button"
            size="sm"
            variant={row.level === 'full' ? 'danger' : 'secondary'}
            className={row.level === 'full' ? TOUCH : ON_CARD}
            loading={busy}
            onClick={() => onPrune(row)}
          >
            Free up space
          </Button>
          <span className={`min-w-0 flex-[1_1_16rem] ${HINT}`}>
            Deletes attachments on solved and closed conversations older than a year. The message and
            the file&apos;s name stay on the conversation, so you can still ask for a resend.
          </span>
        </div>
      )}
    </li>
  )
}
