// MOB-UI — single source of truth for raw colour VALUES used in React
// Native props that can't take a NativeWind class: Ionicons `color=`,
// `ActivityIndicator color=`, `placeholderTextColor=`, and inline
// `style={{ ... }}` objects. For className styling keep using the
// un1t-* / stage-* Tailwind tokens; this module is the hex mirror for
// the prop contexts, so the ~265 scattered hex literals can resolve to
// one place instead of drifting.
//
// `un1t` MUST match mobile/tailwind.config.js — guarded by colors.test.js
// so the JS palette can't silently diverge from the Tailwind tokens.
// `stage` mirrors the web pipeline palette (un1t-crm/tailwind.config.js
// → stage.*) for deal/lead status chips rendered on mobile.
//
// Usage:
//   import { colors } from '../../lib/colors'
//   <Ionicons name="chevron-back" color={colors.text} />
//   <ActivityIndicator color={colors.muted} />
//   <TextInput placeholderTextColor={colors.muted} />

export const un1t = Object.freeze({
  bg: '#FFFFFF',
  surface: '#F3F6F4',
  border: '#DDE4E1',
  muted: '#55625E',
  subtle: '#55625E',
  text: '#17221F',
  accent: '#0F7A5F',
  accentHover: '#0B6650',
  menu: '#0F3D35',
  selected: '#E9F5EF',
  control: '#EEF2F0',
  controlHover: '#DFE6E3',
  danger: '#AD2417',
  dangerHover: '#8A1C11',
  disabledText: '#6B7773',
  menuText: '#BCD6CD',
  menuRaised: '#2B574E',
})

// Label tones: the background and the words on it.
export const tone = Object.freeze({
  mint: Object.freeze({ bg: '#D3ECE3', ink: '#0C4437' }),
  apricot: Object.freeze({ bg: '#FDE3C8', ink: '#6B3606' }),
  plum: Object.freeze({ bg: '#E6DCF5', ink: '#43256F' }),
  rose: Object.freeze({ bg: '#FBDCD7', ink: '#8A1C11' }),
  neutral: Object.freeze({ bg: '#EEF2F0', ink: '#3D4A46' }),
})

// Pipeline / lead status palette (mirrors web tailwind stage.*).
export const stage = Object.freeze({
  new: '#3B82F6',
  social: '#8B5CF6',
  trial: '#10B981',
  conversion: '#F59E0B',
  followup: '#EF4444',
  member: '#059669',
  cold: '#9CA3AF',
  lost: '#DC2626',
  returning: '#6366F1',
})

// A few cross-cutting semantic values that recur in props but aren't
// part of either token set (kept here so they're named, not magic hex).
export const semantic = Object.freeze({
  white: '#FFFFFF',
  black: '#000000',
  danger: '#AD2417',
  warning: '#6B3606',
  success: '#0F7A5F',
})

// Flat convenience export: the un1t tokens at top level + the grouped
// palettes. Most call sites only need `colors.text` / `colors.muted`.
export const colors = Object.freeze({ ...un1t, tone, stage, semantic })

export default colors
