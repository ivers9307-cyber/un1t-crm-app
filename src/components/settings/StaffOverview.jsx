// TEAMSTEPS.1 — everybody's four steps at a glance, under the Setup list. To
// look at only: asking is "Ask for one step", above.
import { Tag } from '@/components/ui'
import RecordTable from '../requests/RecordTable'

const TONE = { done: 'mint', some: 'plum', you: 'apricot', no: 'neutral', unknown: 'rose' }

function Answer({ step: [state, words] }) {
  return TONE[state] ? <Tag tone={TONE[state]}>{words}</Tag> : <span className="text-un1t-subtle">{words}</span>
}

export default function StaffOverview({ rows }) {
  // An owner who is no organisation admin is not shown who has which phone.
  const steps = [['details', 'Details'], ['policies', 'Policies'], ['photo', 'Photo'], ['app', 'App']]
    .filter(([key]) => key !== 'app' || rows.some((r) => r.steps.app[0] !== 'hidden'))
  return (
    <section className="mt-8">
      <h2 id="team-steps" className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">The whole team</h2>
      <p className="mb-3 mt-0.5 text-sm text-un1t-subtle">
        You and the people you manage, asked or not. Nobody is emailed from here.
        {steps.some(([key]) => key === 'app') && ' “Not seen” can also mean they have the app with notifications turned off.'}
      </p>
      {rows.length === 0 ? (
        <p className="border-y border-un1t-border py-8 text-center text-sm text-un1t-subtle">Nobody is at your studios yet.</p>
      ) : (
        <RecordTable
          labelledBy="team-steps"
          rows={rows}
          rowKey={(r) => r.profile_id}
          columns={[
            { key: 'name', header: 'Name', lead: true, rowHeader: true, render: (r) => <span className="font-medium">{r.full_name}</span> },
            { key: 'studio', header: 'Studio', render: (r) => r.location_name },
            ...steps.map(([key, header]) => ({ key, header, render: (r) => <Answer step={r.steps[key]} /> })),
          ]}
        />
      )}
    </section>
  )
}
