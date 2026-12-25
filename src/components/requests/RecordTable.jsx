// A plain table from `md` up. On a phone each row becomes a block: its `lead`
// column as the heading, then one "label  value" line per column. The rows are
// drawn once, so the roles keep it a table when the phone layout applies.
// The label comes from `label`, or from `header` when that is a string.
//
// columns: [{ key, header, label?, lead?, align?, bare?, render }]
//   bare: no label on a phone (a cell of buttons).
//   rowHeader: the cell names its row for a screen reader.
//   render: null means nothing to say, a dash in the table and no line on a phone.
// labelledBy: the id of the heading that names the table.
export default function RecordTable({ columns, rows, rowKey, rowClassName, foot, labelledBy }) {
  const align = (c) => (c.align === 'right' ? 'md:text-right' : '')
  return (
    <div className="border-y border-un1t-border md:overflow-x-auto">
      <table role="table" aria-labelledby={labelledBy} className="w-full border-collapse text-sm tabular-nums max-md:block green:text-[15px]">
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row" className="border-b border-un1t-border text-left text-un1t-subtle">
            {columns.map((c) => (
              <th key={c.key} role="columnheader" scope="col" className={`px-3 py-2 font-medium first:pl-0 last:pr-0 ${align(c)}`}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="divide-y divide-un1t-border max-md:block">
          {rows.map((r) => (
            <tr key={rowKey(r)} role="row" className={`align-middle max-md:block max-md:py-3 ${rowClassName || ''}`}>
              {columns.map((c) => {
                const value = c.render(r)
                const label = c.lead || c.bare ? undefined : c.label ?? (typeof c.header === 'string' ? c.header : undefined)
                const Cell = c.rowHeader ? 'th' : 'td'
                return (
                  <Cell
                    key={c.key}
                    role={c.rowHeader ? 'rowheader' : 'cell'}
                    scope={c.rowHeader ? 'row' : undefined}
                    data-label={label}
                    className={
                      `${c.rowHeader ? 'text-left font-normal ' : ''}text-un1t-text md:px-3 md:py-2.5 md:first:pl-0 md:last:pr-0 ${align(c)} ` +
                      (value == null ? 'max-md:hidden'
                        : c.lead ? 'max-md:block max-md:pb-1 max-md:text-base max-md:font-semibold'
                          : c.bare ? 'max-md:block max-md:pt-2'
                            : 'max-md:flex max-md:items-center max-md:justify-between max-md:gap-4 max-md:py-1 max-md:before:shrink-0 max-md:before:text-un1t-subtle max-md:before:content-[attr(data-label)]')
                    }
                  >
                    <div className={c.lead || c.bare ? '' : 'min-w-0 break-words max-md:text-right'}>
                      {value ?? (label && <><span aria-hidden="true">–</span><span className="sr-only">None</span></>)}
                    </div>
                  </Cell>
                )
              })}
            </tr>
          ))}
        </tbody>
        {foot}
      </table>
    </div>
  )
}
