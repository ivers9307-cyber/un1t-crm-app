// MCPAGENT.2 — test stand-ins for the two tables behind /briefs.
//
// agent_runs and agent_job_recipients (mig 889) are not in the schema snapshot
// until the migration is applied, so the checked fake (createFakeDb) cannot
// serve them yet. This serves those two tables only, with the handful of
// builder calls briefs.js makes, and records every query so a test can read
// which columns and filters were asked for. An unknown table or an unknown
// builder method throws.

export const STUDIO = '00000000-0000-4000-8000-000000000001'
export const OTHER_STUDIO = '00000000-0000-4000-8000-000000000002'
export const JOB = '00000000-0000-4000-8000-0000000000b1'
export const OTHER_JOB = '00000000-0000-4000-8000-0000000000b2'
export const pid = (n) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`
export const rid = (n) => `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`

export const briefDoc = (over = {}) => ({
  kind: 'todays_classes',
  title: "Today's classes",
  local_date: '2026-12-02',
  studio_name: 'Test Studio',
  agent_name: 'Morning Agent',
  plain: false,
  empty: false,
  summary: 'Two classes are nearly full.',
  groups: [],
  items: [
    { id: 'c1', group_id: null, title: '06:30 Strength', tags: [], meta: ['18 of 20 booked', 'Coach: Sam'], advice: 'Offer the two free places to the waitlist.' },
    { id: 'c2', group_id: null, title: '18:00 Conditioning', tags: [], meta: ['4 of 20 booked'], advice: null },
  ],
  ...over,
})

// MCPAGENT.3 — a brief laid out by class: one person in two classes, a class
// with nobody, and a class with more people than the brief lists.
export const groupedBriefDoc = (over = {}) => briefDoc({
  kind: 'sales_brief',
  title: 'Sales brief',
  summary: 'Two people to speak to today.',
  groups: [
    { id: 'c1', title: '06:30 Strength' },
    { id: 'c2', title: '12:15 Conditioning' },
    { id: 'c3', title: '18:00 HYROX', note: 'and 3 more' },
  ],
  items: [
    { id: 'c1:p1', group_id: 'c1', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'], advice: 'Catch her before the warm-up.' },
    { id: 'c3:p2', group_id: 'c3', title: 'Person Two', tags: ['Class pack, 1 credit left'], meta: ['Credits: unknown'], advice: null },
    { id: 'c3:p1', group_id: 'c3', title: 'Person One', tags: ['Final trial class', 'Free trial'], meta: ['Classes attended: 2'], advice: null },
  ],
  ...over,
})

export const runRow = (n, over = {}) => ({
  id: rid(n),
  job_id: JOB,
  location_id: STUDIO,
  local_date: '2026-12-02',
  status: 'ok',
  result: briefDoc(),
  started_at: `2026-12-02T07:${String(n).padStart(2, '0')}:00Z`,
  ...over,
})

// A signed-in person as getCurrentUser() shapes them, at STUDIO.
export const person = (n, role = 'staff', over = {}) => ({
  id: pid(n),
  role,
  profileRole: role === 'master' ? 'master' : 'staff',
  isMaster: role === 'master',
  activeLocation: { id: STUDIO, name: 'Test Studio', features: {} },
  activeAssignment: { permissions: { contacts: true } },
  rolesByLocation: role === 'master' ? {} : { [STUDIO]: role },
  ...over,
})
export const withoutContacts = (user) => ({ ...user, activeAssignment: { permissions: { contacts: false } } })

const TABLES = ['agent_runs', 'agent_job_recipients']

function compare(a, b, ascending) {
  if (a === b) return 0
  const less = a < b ? -1 : 1
  return ascending ? less : -less
}

export function briefsDb({ runs = [], recipients = [], errors = {} } = {}) {
  const tables = { agent_runs: runs, agent_job_recipients: recipients }
  const calls = []
  const from = (table) => {
    if (!TABLES.includes(table)) throw new Error(`briefsDb: unexpected table ${table}`)
    const call = { table, select: null, filters: [], order: null, limit: null }
    calls.push(call)
    const tests = []
    const run = () => {
      if (errors[table]) return { data: null, error: errors[table] }
      let rows = tables[table].filter((row) => tests.every((test) => test(row)))
      if (call.order) rows = [...rows].sort((a, b) => compare(a[call.order.column], b[call.order.column], call.order.ascending))
      if (call.limit != null) rows = rows.slice(0, call.limit)
      return { data: rows, error: null }
    }
    const builder = {
      select(columns) { call.select = columns; return builder },
      eq(column, value) {
        call.filters.push({ column, op: 'eq', value })
        tests.push((row) => row[column] != null && row[column] === value)
        return builder
      },
      in(column, values) {
        call.filters.push({ column, op: 'in', value: values })
        tests.push((row) => values.includes(row[column]))
        return builder
      },
      not(column, op, value) {
        if (op !== 'is' || value !== null) throw new Error('briefsDb: only .not(column, "is", null) is served')
        call.filters.push({ column, op: 'not.is', value })
        tests.push((row) => row[column] != null)
        return builder
      },
      order(column, { ascending = true } = {}) { call.order = { column, ascending }; return builder },
      limit(n) { call.limit = n; return builder },
      maybeSingle() {
        const { data, error } = run()
        if (error) return Promise.resolve({ data: null, error })
        if (data.length > 1) return Promise.resolve({ data: null, error: { message: 'more than one row' } })
        return Promise.resolve({ data: data[0] ?? null, error: null })
      },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject) },
    }
    return builder
  }
  return { from, calls, tables }
}
