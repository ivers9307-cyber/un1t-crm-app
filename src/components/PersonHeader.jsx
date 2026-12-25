// PersonHeader.jsx — PERSON-LINK.1
//
// Presentational header strip for the unified person profile.
// No interactivity — RSC-compatible, no 'use client' needed.
//
// Props:
//   name        — display name of the primary contact
//   stageSlug   — pipeline_stage_slug (optional; renders a pill when set)
//   linkedCount — number of linked accounts (shows chip only when > 1)
//   children    — actions slot (right-aligned; on the profile it drops under
//                 the name when there is no room)
//   large       — the profile's own title: an h1, with a bigger name and avatar
//   avatar      — picture shown in place of the initials (profile only)
//   tags        — more Tags beside the stage

import { Tag } from '@/components/ui'
import { initials } from '@/lib/person-view'

// Tag tone per pipeline_stage_slug (FUNNEL.1 taxonomy); any other is neutral.
const STAGE_PILL = {
  first_class: 'mint',
  second_class: 'mint',
  converted: 'mint',
  member: 'mint',
  pack_member: 'mint',
  rebook: 'apricot',
  trial_done: 'apricot',
  new_lead: 'plum',
  classpass: 'plum',
  gympass: 'plum',
}

function formatStageSlug(slug) {
  return slug ? slug.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : ''
}

export default function PersonHeader({ name, stageSlug, linkedCount, large = false, avatar = null, tags = null, children }) {
  const Heading = large ? 'h1' : 'h2'
  return (
    <div className={large ? 'flex flex-wrap items-start gap-x-4 gap-y-3' : 'flex items-center gap-3'}>
      <div className={`flex min-w-0 flex-1 gap-3 ${large ? 'basis-72 items-start sm:gap-4' : 'items-center'}`}>
        {avatar || (
          <div
            aria-hidden="true"
            className={`grid shrink-0 place-items-center rounded-full bg-tone-mint font-semibold text-tone-mint-ink ${large ? 'h-14 w-14 text-lg sm:h-16 sm:w-16' : 'h-12 w-12 text-base'}`}
          >
            {initials(name)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <Heading className={large ? 'break-words text-2xl font-bold leading-tight text-un1t-text sm:text-[28px]' : 'truncate text-lg font-semibold text-un1t-text'}>
            {name || '—'}
          </Heading>
          <div className={`flex flex-wrap items-center gap-1.5 ${large ? 'mt-1.5' : 'mt-0.5'}`}>
            {stageSlug && <Tag tone={STAGE_PILL[stageSlug] || 'neutral'}>{formatStageSlug(stageSlug)}</Tag>}
            {linkedCount > 1 && <Tag>{linkedCount} linked accounts</Tag>}
            {tags}
          </div>
        </div>
      </div>

      {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
    </div>
  )
}
