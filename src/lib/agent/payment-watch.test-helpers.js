// MIACARD.1 — a small in-memory query double for the payment-watch tests. It
// applies the filters it is given, so a missing condition (a claim that does
// not check the status) shows up as a wrong result rather than passing.
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

export function memoryDb(tables, { errors = {} } = {}) {
  let nextId = 1
  return {
    tables,
    from(table) {
      const filters = []
      let op = 'select'
      let patch = null
      let limit = null
      let order = null
      const run = () => {
        const error = errors[`${table}.${op}`] || null
        if (error) return { data: null, error }
        const rows = (tables[table] ||= [])
        if (op === 'insert') {
          const row = { id: `row-${nextId++}`, ...patch }
          if (table === 'mia_payment_watches'
            && rows.some((r) => r.conversation_id === row.conversation_id && ['watching', 'settling'].includes(r.status))) {
            return { data: null, error: { code: '23505', message: 'duplicate key' } }
          }
          rows.push(row)
          return { data: [row], error: null }
        }
        let hit = rows.filter((r) => filters.every((f) => f(r)))
        if (op === 'update') hit.forEach((r) => Object.assign(r, patch))
        if (order) hit = [...hit].sort((a, b) => cmp(a[order.col], b[order.col]) * (order.asc ? 1 : -1))
        if (limit !== null) hit = hit.slice(0, limit)
        return { data: hit.map((r) => ({ ...r })), error: null }
      }
      const one = () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } }
      const b = {
        select() { return b },
        insert(row) { op = 'insert'; patch = row; return b },
        update(p) { op = 'update'; patch = p; return b },
        eq(c, v) { filters.push((r) => r[c] === v); return b },
        in(c, vs) { filters.push((r) => vs.includes(r[c])); return b },
        is(c, v) { filters.push((r) => (r[c] ?? null) === v); return b },
        not(c, _o, v) { filters.push((r) => (r[c] ?? null) !== v); return b },
        gte(c, v) { filters.push((r) => r[c] >= v); return b },
        lt(c, v) { filters.push((r) => r[c] < v); return b },
        order(col, o) { order = { col, asc: o?.ascending !== false }; return b },
        limit(n) { limit = n; return b },
        range(a, z) { limit = z - a + 1; return b },
        maybeSingle: async () => one(),
        single: async () => one(),
        then: (ok, bad) => Promise.resolve(run()).then(ok, bad),
      }
      return b
    },
  }
}
