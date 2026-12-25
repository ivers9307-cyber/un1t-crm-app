import { DoorOpen, Flag, GraduationCap, Mic, Star, UserPlus } from 'lucide-react'

export const ALL_SIZES = [1, 2, 3, 4, 5, 6, 8]

// Kind metadata. Order = picker display order. The tuple
// [icon, label, description, dateLabel, sizeLabel, sizeHint] is
// surfaced through the UI; behaviour-defining flags
// (showWaves, showLogos, hasRaceDayControl) live next to it so
// adding a new kind is a one-tuple change.
export const KINDS = [
  {
    value: 'race',
    label: 'Race',
    icon: Flag,
    description: 'Multiple waves, team-first signup, race-day control panel, TV display.',
    sectionLabel: 'Race details',
    dateLabel: 'Race date',
    timeLabel: null, // races use waves, not a single start_time
    sizeLabel: 'Allowed team sizes',
    sizeHint: 'The signup form shows a radio constrained to these sizes. For each size > 1, the form renders N−1 additional name+email pairs. Hyrox formats: 1 (singles), 2 (doubles), 4 (relay).',
    submitLabel: 'Create race',
    showWaves: true,
    showLogos: true,
    defaultStaffRequired: 4,
  },
  {
    value: 'workshop',
    label: 'Workshop',
    icon: GraduationCap,
    description: 'Hands-on, capacity-limited, single time slot. Per-spot name + email capture.',
    sectionLabel: 'Workshop details',
    dateLabel: 'Workshop date',
    timeLabel: 'Start time',
    sizeLabel: 'Available group sizes',
    sizeHint: 'How customers can buy spots: 1 = solo, 2 = bring a friend, larger sizes = group buys. For sizes > 1, the signup form captures name + email for every spot.',
    submitLabel: 'Create workshop',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 1,
  },
  {
    value: 'seminar',
    label: 'Seminar',
    icon: Mic,
    description: 'Talk / lecture style, capacity-limited, single time slot.',
    sectionLabel: 'Seminar details',
    dateLabel: 'Seminar date',
    timeLabel: 'Start time',
    sizeLabel: 'Available group sizes',
    sizeHint: 'How customers can buy spots: 1 = solo, 2 = bring a friend, larger sizes = group buys. For sizes > 1, the signup form captures name + email for every spot.',
    submitLabel: 'Create seminar',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 1,
  },
  {
    value: 'open_day',
    label: 'Open day',
    icon: DoorOpen,
    description: 'Often free or token price, larger capacity, single time slot.',
    sectionLabel: 'Open day details',
    dateLabel: 'Open day date',
    timeLabel: 'Start time',
    sizeLabel: 'Available group sizes',
    sizeHint: 'How customers can buy spots: 1 = solo, 2 = bring a friend, larger sizes = group buys. For sizes > 1, the signup form captures name + email for every spot.',
    submitLabel: 'Create open day',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 2,
  },
  {
    value: 'masterclass',
    label: 'Masterclass',
    icon: Star,
    description: 'Premium one-off with a guest coach. Capacity-limited, single time slot.',
    sectionLabel: 'Masterclass details',
    dateLabel: 'Masterclass date',
    timeLabel: 'Start time',
    sizeLabel: 'Available group sizes',
    sizeHint: 'How customers can buy spots: 1 = solo, 2 = bring a friend, larger sizes = group buys. For sizes > 1, the signup form captures name + email for every spot.',
    submitLabel: 'Create masterclass',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 1,
  },
  {
    value: 'lead_gen',
    label: 'Lead Gen',
    icon: UserPlus,
    description: 'Signup form to capture name, email & phone. No date or time: contacts go straight into the sales funnel.',
    sectionLabel: 'Lead gen form details',
    dateLabel: null,
    timeLabel: null,
    sizeLabel: null,
    sizeHint: null,
    submitLabel: 'Create form',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 0,
    // Lead Gen is a pure data-capture form: no date/time/waves/team
    // sizes/pricing. These flags collapse the form down to the
    // essentials and tell the submit handler to skip date + wave
    // synthesis entirely.
    isLeadGen: true,
  },
]

export const kindMeta = (k) => KINDS.find((x) => x.value === k) || KINDS[0]
