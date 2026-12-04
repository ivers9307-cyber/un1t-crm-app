// MCPAGENT.2 — a stored brief on /briefs/[id] (spec 2.5): the same content, in
// the same order and with the same copy as the email (brief-email.js).
//
// Every string is rendered as a text node. The summary and each "Suggested
// approach" are the agent's words: they are never markup and never a link.
// The grey panels mark those words; everything else is read from the CRM.
//
// MCPAGENT.3 — a grouped brief (the sales brief, by class) shows a heading per
// group and under it that group's items, or the email's "Nobody to flag". An
// item's tags are chips in one neutral slate style. A notes group (the
// email's isBriefNotesGroup) shows its heading and its note only.
//
// MCPAGENT.4 — what is shown, and in what order, is decided once by
// briefSections (shared/brief-view.js); the phone screen renders from the same
// answer, so the two cannot drift.
//
// SALESBRIEF.2 — the brief is laid out in briefSections' `sections`: a row of
// numbers on top, each section's heading over its groups, and one line for
// the groups with nobody under them. Alerts are amber chips beside the slate
// tags, and a person's name links to their contact page.
//
// No hooks and no handlers, so this renders on the server or the client.

import { Card } from '@/components/ui'
import { BRIEF_SUMMARY_LABEL, BRIEF_ADVICE_LABEL, BRIEF_PREPARED_BY, formatBriefDate, briefSections } from '@shared/brief-view'

const text = (value) => (typeof value === 'string' ? value : '')

function AgentWords({ label, children, size = 'text-sm' }) {
  return (
    <div className="border-l-2 border-un1t-border bg-un1t-bg px-3 py-2">
      <p className="text-[10px] font-bold uppercase tracking-wider text-un1t-muted">{label}</p>
      <p className={`${size} text-un1t-text pt-0.5 break-words`}>{children}</p>
    </div>
  )
}

const CONTACT_ID = /^[0-9a-f-]{36}$/i

// `item` is one of briefSections' items. `nested`: it sits under a group
// heading, so its own heading is one level down. With a contact, the name
// links to the contact's page (the id is code's, never the agent's words).
function BriefItem({ item, nested = false }) {
  const { tags, meta, advice } = item
  const alerts = Array.isArray(item.alerts) ? item.alerts : []
  const chips = tags.length + alerts.length
  const name = CONTACT_ID.test(item.contact_id || '')
    ? <a href={`/contacts/${item.contact_id}`} className="underline decoration-un1t-border underline-offset-2 hover:decoration-un1t-text">{item.title}</a>
    : item.title
  return (
    <Card title={nested ? undefined : item.title}>
      {nested && <h4 className="mb-2 text-sm font-semibold text-un1t-text break-words">{name}</h4>}
      {chips > 0 && (
        <ul className={`flex flex-wrap gap-1.5 ${meta.length > 0 || advice ? 'mb-2' : ''}`}>
          {tags.map((tag, index) => (
            <li key={`t${index}`} className="rounded-full bg-slate-500/10 px-2 py-0.5 text-xs font-medium text-slate-700 break-words">{tag}</li>
          ))}
          {alerts.map((tag, index) => (
            <li key={`a${index}`} className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 break-words">{tag}</li>
          ))}
        </ul>
      )}
      {meta.length > 0 && (
        <ul className="space-y-0.5">
          {meta.map((line, index) => (
            <li key={index} className="text-sm text-un1t-subtle break-words">{line}</li>
          ))}
        </ul>
      )}
      {advice && (
        <div className={meta.length > 0 ? 'mt-3' : ''}>
          <AgentWords label={BRIEF_ADVICE_LABEL}>{advice}</AgentWords>
        </div>
      )}
    </Card>
  )
}

// A row of numbers, each over its label.
function BriefStats({ stats, small = false }) {
  if (stats.length === 0) return null
  return (
    <dl className="flex flex-wrap gap-2">
      {stats.map((stat, index) => (
        <div key={index} className="min-w-[6.5rem] flex-1 rounded-lg border border-un1t-border bg-un1t-surface px-3 py-2">
          <dd className={`${small ? 'text-lg' : 'text-2xl'} font-extrabold text-un1t-text`}>{stat.value}</dd>
          <dt className="text-xs text-un1t-subtle">{stat.label}</dt>
        </div>
      ))}
    </dl>
  )
}

// A group's heading, then its numbers, its line when nobody is under it or
// its people, its lines, then its note.
function BriefGroup({ group }) {
  return (
    <section aria-label={group.title || undefined} className="border-t border-un1t-border pt-3">
      {group.title && <h3 className="mb-2 text-[15px] font-bold text-un1t-text break-words">{group.title}</h3>}
      {group.stats.length > 0 && <div className="mb-2"><BriefStats stats={group.stats} small /></div>}
      {group.emptyLine && <p className="text-sm text-un1t-muted">{group.emptyLine}</p>}
      {group.items.length > 0 && (
        <div className="space-y-3">
          {group.items.map((item, index) => (
            <BriefItem key={item.id ?? index} item={item} nested />
          ))}
        </div>
      )}
      {group.lines.map((line, index) => (
        <p key={index} className="text-sm text-un1t-subtle break-words">{line}</p>
      ))}
      {group.note && <p className="mt-2 text-xs text-un1t-muted break-words">{group.note}</p>}
    </section>
  )
}

// A section: its heading and its line of explanation, its groups, then the
// one line naming the groups with nobody under them.
function BriefSection({ section }) {
  return (
    <div className="space-y-3">
      {section.title && (
        <div className="border-t-2 border-un1t-text pt-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-un1t-text">{section.title}</h3>
          {section.sub && <p className="text-sm text-un1t-muted">{section.sub}</p>}
        </div>
      )}
      {section.groups.map((group) => (
        <BriefGroup key={group.id} group={group} />
      ))}
      {section.quietLine && <p className="text-sm text-un1t-muted break-words">{section.quietLine}</p>}
    </div>
  )
}

/**
 * @param {object} props
 * @param {object} props.brief a BriefDoc (src/lib/studio-agents/brief-doc.js)
 */
export default function BriefView({ brief }) {
  const doc = brief && typeof brief === 'object' ? brief : {}
  const { notice, summary, emptyBody, groups, loose, stats, sections } = briefSections(doc)
  // Under group headings an item's own heading is one level down, and so is
  // an item whose group is missing.
  const grouped = groups.length > 0
  const studioName = text(doc.studio_name).trim()
  const agentName = text(doc.agent_name).trim()
  const hasList = Boolean(notice || summary || grouped || loose.length > 0)

  return (
    <article>
      <header className="mb-6">
        <h2 className="text-2xl font-bold mb-1 break-words">{text(doc.title)}</h2>
        <p className="text-sm text-un1t-subtle">
          <span>{formatBriefDate(doc.local_date, { year: true })}</span>
          {studioName && (
            <>
              <span aria-hidden="true">{' · '}</span>
              <span>{studioName}</span>
            </>
          )}
        </p>
        {agentName && <p className="text-xs text-un1t-muted mt-1">{`${BRIEF_PREPARED_BY} ${agentName}`}</p>}
      </header>

      {emptyBody && !hasList ? (
        <p className="text-base font-semibold text-un1t-text">{emptyBody}</p>
      ) : (
        <div className="space-y-3">
          {emptyBody && <p className="text-base font-semibold text-un1t-text">{emptyBody}</p>}
          {notice && (
            <p className="rounded-md border border-un1t-border px-3 py-2 text-sm text-un1t-subtle">{notice}</p>
          )}
          <BriefStats stats={stats} />
          {summary && <AgentWords label={BRIEF_SUMMARY_LABEL} size="text-base">{summary}</AgentWords>}
          {sections.map((section, index) => (
            <BriefSection key={section.id ?? `rest:${index}`} section={section} />
          ))}
          {loose.map((item, index) => (
            <BriefItem key={item.id ? `loose:${item.id}` : `loose:${index}`} item={item} nested={grouped} />
          ))}
        </div>
      )}
    </article>
  )
}
