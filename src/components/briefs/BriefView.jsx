// MCPAGENT.2 — a stored brief on /briefs/[id] (spec 2.5): the same content, in
// the same order and with the same copy as the email (brief-email.js).
//
// Every string is rendered as a text node. The summary and each "Suggested
// approach" are the agent's words: they are never markup and never a link.
// The shaded panels mark those words; everything else is read from the CRM.
//
// MCPAGENT.3 — a grouped brief (the sales brief, by class) shows a heading per
// group and under it that group's items, or the email's "Nobody to flag". An
// item's tags are chips in one neutral style. A notes group (the
// email's isBriefNotesGroup) shows its heading and its note only.
//
// MCPAGENT.4 — what is shown, and in what order, is decided once by
// briefSections (shared/brief-view.js); the phone screen renders from the same
// answer, so the two cannot drift.
//
// SALESBRIEF.2 — the brief is laid out in briefSections' `sections`: a row of
// numbers on top, each section's heading over its groups, and one line for
// the groups with nobody under them. Alerts are apricot chips beside the
// neutral tags, and a person's name links to their contact page.
//
// No hooks and no handlers, so this renders on the server or the client.

import { Tag } from '@/components/ui'
import { BRIEF_SUMMARY_LABEL, BRIEF_ADVICE_LABEL, BRIEF_PREPARED_BY, formatBriefDate, briefSections } from '@shared/brief-view'

const text = (value) => (typeof value === 'string' ? value : '')

function AgentWords({ label, children, size = 'text-base' }) {
  return (
    <div className="max-w-[68ch] rounded-xl bg-un1t-surface px-4 py-3">
      <p className="text-sm font-semibold text-un1t-subtle">{label}</p>
      <p className={`${size} pt-0.5 leading-relaxed text-un1t-text break-words`}>{children}</p>
    </div>
  )
}

// A stored tag can be long, so here it wraps rather than running off a phone.
const WRAPPING_TAG = '!whitespace-normal break-words'

const CONTACT_ID = /^[0-9a-f-]{36}$/i

// `item` is one of briefSections' items. `nested`: it sits under a group
// heading, so its own heading is one level down. With a contact, the name
// links to the contact's page (the id is code's, never the agent's words).
function BriefItem({ item, nested = false }) {
  const { tags, meta, advice } = item
  const alerts = Array.isArray(item.alerts) ? item.alerts : []
  const chips = tags.length + alerts.length
  const name = CONTACT_ID.test(item.contact_id || '')
    ? <a href={`/contacts/${item.contact_id}`} className="relative max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3 max-md:after:content-[''] underline decoration-un1t-border underline-offset-2 hover:decoration-un1t-text">{item.title}</a>
    : item.title
  const Heading = nested ? 'h4' : 'h3'
  return (
    <div className="space-y-2 border-t border-un1t-border py-4">
      <Heading className="text-base font-semibold text-un1t-text break-words green:text-[17px]">{nested ? name : item.title}</Heading>
      {chips > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {tags.map((tag, index) => (
            <li key={`t${index}`}><Tag className={WRAPPING_TAG}>{tag}</Tag></li>
          ))}
          {alerts.map((tag, index) => (
            <li key={`a${index}`}><Tag tone="apricot" className={WRAPPING_TAG}>{tag}</Tag></li>
          ))}
        </ul>
      )}
      {meta.length > 0 && (
        <ul className="space-y-0.5">
          {meta.map((line, index) => (
            <li key={index} className="text-sm text-un1t-subtle break-words green:text-[15px]">{line}</li>
          ))}
        </ul>
      )}
      {advice && <AgentWords label={BRIEF_ADVICE_LABEL} size="text-sm green:text-base">{advice}</AgentWords>}
    </div>
  )
}

// A row of numbers, each over its label.
function BriefStats({ stats, small = false }) {
  if (stats.length === 0) return null
  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-4">
      {stats.map((stat, index) => (
        <div key={index} className="min-w-[6.5rem] max-w-[13rem]">
          <dd className={`${small ? 'text-xl' : 'text-3xl'} font-bold leading-tight tabular-nums text-un1t-text`}>{stat.value}</dd>
          <dt className="text-sm text-un1t-subtle">{stat.label}</dt>
        </div>
      ))}
    </dl>
  )
}

// A group's heading, then its numbers, its line when nobody is under it or
// its people, its lines, then its note.
function BriefGroup({ group }) {
  return (
    <section aria-label={group.title || undefined} className="pt-4">
      {group.title && <h3 className="mb-2.5 text-lg font-bold leading-tight text-un1t-text break-words">{group.title}</h3>}
      {group.stats.length > 0 && <div className="mb-3"><BriefStats stats={group.stats} small /></div>}
      {group.emptyLine && <p className="text-sm text-un1t-subtle">{group.emptyLine}</p>}
      {group.items.length > 0 && (
        <div className="border-b border-un1t-border">
          {group.items.map((item, index) => (
            <BriefItem key={item.id ?? index} item={item} nested />
          ))}
        </div>
      )}
      {group.lines.map((line, index) => (
        <p key={index} className="max-w-[68ch] text-base text-un1t-text break-words">{line}</p>
      ))}
      {group.note && <p className="mt-2 text-sm text-un1t-subtle break-words">{group.note}</p>}
    </section>
  )
}

// A section: its heading and its line of explanation, its groups, then the
// one line naming the groups with nobody under them.
function BriefSection({ section }) {
  return (
    <div className="space-y-2">
      {section.title && (
        <div className="border-t border-un1t-border pt-6">
          <h3 className="text-xl font-bold leading-tight text-un1t-text green:text-[22px]">{section.title}</h3>
          {section.sub && <p className="mt-0.5 text-sm text-un1t-subtle">{section.sub}</p>}
        </div>
      )}
      {section.groups.map((group) => (
        <BriefGroup key={group.id} group={group} />
      ))}
      {section.quietLine && <p className="pt-2 text-sm text-un1t-subtle break-words">{section.quietLine}</p>}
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
        <p className="text-sm text-un1t-subtle green:text-base">
          <span>{formatBriefDate(doc.local_date, { year: true })}</span>
          {studioName && (
            <>
              <span aria-hidden="true">{' · '}</span>
              <span>{studioName}</span>
            </>
          )}
        </p>
        <h2 className="mt-1.5 text-2xl font-bold leading-[1.15] text-un1t-text break-words green:text-[32px]">{text(doc.title)}</h2>
        {agentName && <p className="mt-1.5 text-sm text-un1t-subtle">{`${BRIEF_PREPARED_BY} ${agentName}`}</p>}
      </header>

      {emptyBody && !hasList ? (
        <p className="text-lg text-un1t-text">{emptyBody}</p>
      ) : (
        <div className="space-y-6">
          {emptyBody && <p className="text-lg text-un1t-text">{emptyBody}</p>}
          {notice && (
            <p className="rounded-xl bg-tone-apricot px-4 py-3 text-sm text-tone-apricot-ink">{notice}</p>
          )}
          <BriefStats stats={stats} />
          {summary && <AgentWords label={BRIEF_SUMMARY_LABEL} size="text-base green:text-[17px]">{summary}</AgentWords>}
          {sections.map((section, index) => (
            <BriefSection key={section.id ?? `rest:${index}`} section={section} />
          ))}
          {loose.length > 0 && (
            <div className="border-b border-un1t-border">
              {loose.map((item, index) => (
                <BriefItem key={item.id ? `loose:${item.id}` : `loose:${index}`} item={item} nested={grouped} />
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  )
}
