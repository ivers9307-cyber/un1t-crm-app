// LOOK.1: one theme for the Recharts charts. Every colour is a CSS variable
// from globals.css, so a chart follows the look it is drawn in without knowing
// which one that is.
//
//   <CartesianGrid {...chartTheme.grid} />
//   <XAxis dataKey="month" {...chartTheme.axis} />
//   <Tooltip {...chartTheme.tooltip} />
//   <Bar dataKey="sales" fill={chartSeries(0)} {...chartTheme.bar} />
//
// Name lines and bars directly where there is room: the series colours are
// close in lightness, so colour must not be the only way to tell them apart.

/**
 * A look colour as a CSS value. Works in SVG attributes and in inline styles.
 * @param {string} name     token without its prefix, e.g. 'accent', 'tone-mint-ink'
 * @param {number} [alpha]  0 to 1
 * @returns {string}
 */
export function chartColor(name, alpha) {
  return alpha == null ? `rgb(var(--un1t-${name}))` : `rgb(var(--un1t-${name}) / ${alpha})`
}

/** Strongest first: a chart with one series uses the accent. */
export const CHART_SERIES = Object.freeze([
  chartColor('accent'),
  chartColor('tone-apricot-ink'),
  chartColor('tone-plum-ink'),
  chartColor('danger'),
  chartColor('subtle'),
])

/** Colour for the nth series; goes round again past the end. */
export function chartSeries(index) {
  return CHART_SERIES[index % CHART_SERIES.length]
}

export const chartTheme = Object.freeze({
  grid: Object.freeze({ stroke: chartColor('border'), vertical: false }),
  axis: Object.freeze({
    stroke: chartColor('border'),
    tick: Object.freeze({ fill: chartColor('subtle'), fontSize: 13 }),
    tickLine: false,
    axisLine: false,
  }),
  tooltip: Object.freeze({
    cursor: Object.freeze({ fill: chartColor('subtle', 0.08), stroke: chartColor('border') }),
    contentStyle: Object.freeze({
      background: chartColor('bg'),
      border: `1px solid ${chartColor('border')}`,
      borderRadius: 10,
      color: chartColor('text'),
      fontSize: 13,
    }),
    labelStyle: Object.freeze({ color: chartColor('text'), fontWeight: 600 }),
  }),
  legend: Object.freeze({ wrapperStyle: Object.freeze({ color: chartColor('subtle'), fontSize: 13 }) }),
  bar: Object.freeze({ radius: Object.freeze([8, 8, 0, 0]) }),
  line: Object.freeze({ strokeWidth: 3, dot: false }),
  // Bars other than the current one, and last year's line.
  quietBar: chartColor('tone-mint'),
  compareLine: Object.freeze({ stroke: chartColor('subtle'), strokeWidth: 2.5, strokeDasharray: '5 5', dot: false }),
})
