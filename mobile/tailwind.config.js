// Mirrors the intent-based un1t-* token names in
// /tailwind.config.js (web, renamed in UI-FOUND.1) so a component
// referencing bg-un1t-surface renders the same on both platforms.
// MOB-UI.1.

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './components/**/*.{js,jsx,ts,tsx}', 
    // Staff helpers that hold class names. A member helper is not added here:
    // its unused names would start to style member screens.
    './lib/{ui-styles,issues-api,candidates-view,expense-review,cars-api,contact-command-centre,invoice-review,mail-digest,shelly,events-api,mail-conversations,dashboard-api}.js',
    './lib/biometric-lock.jsx',
    // The studio colours (pickLocationColor) are class names too.
    '../shared/location-colors.js',
  ],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        // APPLOOK.1: the web's green look (globals.css, [data-look='green']).
        // lib/colors.js is the twin; colors.test.js holds all three together.
        'un1t-bg': '#FFFFFF',
        'un1t-surface': '#F3F6F4',
        'un1t-border': '#DDE4E1',
        'un1t-muted': '#55625E',
        'un1t-subtle': '#55625E',
        'un1t-text': '#17221F',
        'un1t-accent': '#0F7A5F',
        'un1t-accent-hover': '#0B6650',
        'un1t-menu': '#0F3D35',
        'un1t-selected': '#E9F5EF',
        'un1t-control': '#EEF2F0',
        'un1t-control-hover': '#DFE6E3',
        'un1t-danger': '#AD2417',
        'un1t-danger-hover': '#8A1C11',
        'un1t-disabled-text': '#6B7773',
        'un1t-menu-text': '#BCD6CD',
        'un1t-menu-raised': '#2B574E',
        // Label tones: background, then the words on it. A label always has words.
        tone: {
          mint: { DEFAULT: '#D3ECE3', ink: '#0C4437' },
          apricot: { DEFAULT: '#FDE3C8', ink: '#6B3606' },
          plum: { DEFAULT: '#E6DCF5', ink: '#43256F' },
          rose: { DEFAULT: '#FBDCD7', ink: '#8A1C11' },
          neutral: { DEFAULT: '#EEF2F0', ink: '#3D4A46' },
        },
        // ── PHASE2 (one-app merge) member tokens — the NAMES are the
        // historical Afterglow (Graft) vocabulary (iron/chalk/pearl,
        // spec 2026-08-01-graft-afterglow-design.md), kept because the
        // 27 member screens reference them; the VALUES are Repset (P4b,
        // 2026-08-17). Member-app screens use these; staff screens stay
        // on un1t-*. Zero key overlap.
        //   iron-*  — Repset ink: #131316 ground, #1C1C21 raised;
        //             raised/hairline re-derived on the same lightness
        //             steps the Afterglow graphite ramp used.
        //   chalk   — Repset bone #F1EEE7; chalk-2/3 are bone→ink mixes
        //             holding the old secondary/tertiary contrast
        //             (~8.8:1 / ~3.8:1 on the ground).
        //   pearl   — resting (unlit) accent: bone at the same ~89%
        //             per-channel emphasis the Afterglow pearl had to
        //             its chalk. Quiet states NEVER take volt.
        //   volt    — the ONLY lit/earned accent (the app-mark green).
        //   Zone DATA colours live in shared/zone-colors — unchanged. ──
        'iron-bg': '#131316',       // Repset ink ground
        'iron-surface': '#1C1C21',  // raised ink
        'iron-raised': '#24242A',
        'iron-hairline': '#2A2A31',
        chalk: '#F1EEE7',           // primary text (bone) — never pure #FFF
        'chalk-2': '#B3B2AC',
        'chalk-3': '#727170',
        pearl: '#D6D2C9',           // resting accent (unlit state)
        // ── Repset brand signal — the volt-green of the app mark
        // (public/repset-mark.svg). P4b: promoted from switcher-only to
        // THE earned accent of the member surface (lit states only). ──
        volt: '#D6FF3D',
      },
      // APPLOOK.10: the design's row and section titles. The standard text-base
      // and text-lg are 14 and 15.75 here (a rem is 14), and the member screens
      // use them, so the staff app has its own two names.
      fontSize: {
        row: ['16px', { lineHeight: '22px' }],
        section: ['18px', { lineHeight: '24px' }],
      },
      fontFamily: {
        sans: ['System'],
        // ── PHASE2 — Graft (Afterglow) type system, ported from champ.
        // Two-tier numeral rule: `display*` = EARNED numbers + headings
        // (Archivo Expanded, wdth 125 instanced TTFs); `mono` =
        // body-sourced telemetry ONLY (bpm, minutes, timestamps).
        // Body = Figtree. Fonts loaded by the member-app tree. ──
        display: ['ArchivoExpanded-SemiBold'],
        'display-bold': ['ArchivoExpanded-Bold'],
        'display-black': ['ArchivoExpanded-Black'],
        body: ['Figtree_400Regular'],
        'body-medium': ['Figtree_500Medium'],
        'body-semibold': ['Figtree_600SemiBold'],
        'body-bold': ['Figtree_700Bold'],
        mono: ['IBMPlexMono_500Medium'],
      },
    },
  },
  plugins: [],
}
