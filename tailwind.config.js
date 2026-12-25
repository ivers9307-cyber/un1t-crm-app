// LOOK.1: a staff colour is a CSS variable holding space-separated RGB
// channels (set in src/app/globals.css), so one class works in both looks and
// opacity classes such as bg-un1t-border/60 keep working.
const look = (name) => `rgb(var(--un1t-${name}) / <alpha-value>)`
const tone = (name) => ({ DEFAULT: look(`tone-${name}`), ink: look(`tone-${name}-ink`) })

/** @type {import('tailwindcss').Config} */
module.exports = {
  // `shared/` is included so Tailwind picks up class strings used by
  // shared helpers (e.g. shared/location-colors.js — chip palette
  // imported by both web and mobile). Without this entry the JIT
  // compiler never sees those classes and they render unstyled.
  content: ['./src/**/*.{js,jsx}', './shared/**/*.{js,jsx}'],
  theme: {
    extend: {
      // Marketing-site typography (WEBSITE-REDESIGN 2026-06). The CSS
      // variable is set by src/app/welcome/layout.js via next/font, so
      // these families only resolve inside the /welcome segment — the CRM
      // app keeps the default stack. Poppins-only brand decision
      // (2026-06-11): `display` is the same family — display text gets
      // its voice from weight (700–900) + uppercase + tracking, kept as
      // a separate utility so the markup stays semantic and a future
      // display face is a one-line swap here.
      fontFamily: {
        display: ['var(--font-body)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        body: ['var(--font-body)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      // LOOK.1: text-xs is 12px today and 13px in the green look.
      fontSize: {
        xs: ['var(--text-xs-size, 0.75rem)', { lineHeight: 'var(--text-xs-line, 1rem)' }],
      },
      colors: {
        // Editorial funnel pages (TRIALFIRST.1): the pale band between
        // the black sections. One token so the four pages cannot drift.
        lp: { pale: '#F5F5F3' },
        // Host portal themes (HOSTTHEME.1): every value is a CSS variable set on
        // the [data-host-theme] wrapper in globals.css, so one class works in both themes.
        host: {
          bg: 'var(--host-bg)',
          panel: 'var(--host-panel)',
          well: 'var(--host-well)',
          hover: 'var(--host-hover)',
          input: 'var(--host-input)',
          border: 'var(--host-border)',
          edge: 'var(--host-edge)',
          text: 'var(--host-text)',
          label: 'var(--host-label)',
          hint: 'var(--host-hint)',
          faint: 'var(--host-faint)',
          accent: 'var(--host-accent)',
          'on-accent': 'var(--host-on-accent)',
          ok: 'var(--host-ok)',
          'ok-bg': 'var(--host-ok-bg)',
          'ok-edge': 'var(--host-ok-edge)',
          warn: 'var(--host-warn)',
          'warn-bg': 'var(--host-warn-bg)',
          'warn-edge': 'var(--host-warn-edge)',
          bad: 'var(--host-bad)',
          'bad-bg': 'var(--host-bad-bg)',
          'bad-edge': 'var(--host-bad-edge)',
          info: 'var(--host-info)',
          'info-bg': 'var(--host-info-bg)',
          'info-edge': 'var(--host-info-edge)',
          star: 'var(--host-star)',
          danger: 'var(--host-danger)',
          'on-danger': 'var(--host-on-danger)',
        },
        un1t: {
          // Intent-based tokens (UI-FOUND.1). Names previously meant
          // their opposite (e.g. `black` held #FFFFFF) after a
          // dark→light retrofit; renamed so a class never lies about
          // its colour. The values live in globals.css since LOOK.1.
          bg: look('bg'),           // was `black`: page background
          surface: look('surface'), // was `dark`: cards / raised
          border: look('border'),   // was `gray`: hairlines
          muted: look('muted'),     // was `mid`: secondary text
          subtle: look('subtle'),   // was `light`: tertiary text
          text: look('text'),       // was `white`: primary text
          accent: look('accent'),
          // LOOK.1: new with the green look; in the classic look each one
          // resolves to what those places already use.
          'accent-hover': look('accent-hover'),
          menu: look('menu'),
          selected: look('selected'),
          control: look('control'),
          'control-hover': look('control-hover'),
          danger: look('danger'),
          'danger-hover': look('danger-hover'),
          'disabled-text': look('disabled-text'),
        },
        // Label tones (the Tag part). Colour never stands alone: a tag has words.
        tone: {
          mint: tone('mint'),
          apricot: tone('apricot'),
          plum: tone('plum'),
          rose: tone('rose'),
          neutral: tone('neutral'),
        },
        stage: {
          new: '#3B82F6',
          social: '#8B5CF6',
          trial: '#10B981',
          conversion: '#F59E0B',
          followup: '#EF4444',
          member: '#059669',
          cold: '#9CA3AF',
          lost: '#DC2626',
          returning: '#6366F1',
        },
        // Channel identity — the one sanctioned use of colour beyond
        // semantic state (INBOX-REDESIGN 2026-07). Values darkened from
        // brand hues for AA text/ring contrast on the light canvas.
        channel: {
          wa: '#1F9D57', // WhatsApp
          ig: '#D6417E', // Instagram
          em: '#3E6FD6', // Email
        },
        // Mia / AI accent (approvals, agent state). Solid, never a gradient.
        mia: '#6D5CE0',
      }
    }
  },
  plugins: [
    // `green:` applies only inside the green look (LOOK.1).
    ({ addVariant }) => addVariant('green', '[data-look="green"] &'),
  ],
}
