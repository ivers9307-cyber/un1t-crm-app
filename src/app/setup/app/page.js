import { headers } from 'next/headers'
import { Bell, MapPin } from 'lucide-react'
import { buttonClasses } from '@/components/ui'
import { QUIET, StepHead, WIDE, WideLink } from '@/components/setup/parts'
import { APP_STORE_URL, PLAY_STORE_URL } from '@/lib/staff-app-links'
import { loadSetupPage } from '../load'

const STORES = [
  { key: 'apple', label: 'Get it on the App Store', short: 'On an iPhone? Get it on the App Store', href: APP_STORE_URL },
  { key: 'google', label: 'Get it on Google Play', short: 'On Android? Get it on Google Play', href: PLAY_STORE_URL },
]
const NEEDS = [[Bell, 'Notifications', 'Rota changes and messages'], [MapPin, 'Location', 'Records when you arrive for a shift']]

export default async function SetupAppPage() {
  const { user, setup } = await loadSetupPage('app')
  const android = /android/i.test((await headers()).get('user-agent') || '')
  const [mine, other] = android ? [...STORES].reverse() : STORES
  const installed = setup.steps.find((s) => s.key === 'app').state === 'done'
  return (
    <>
      <StepHead setup={setup} step="app" title={installed ? 'You have the app' : setup.hereBefore ? 'Get the app' : 'Now get the app'} lead={installed ? 'You are signed in to it on your phone.' : 'Your shifts and messages are there. It also asks you about two things a browser cannot do.'} />
      {installed ? <WideLink href="/setup">Back to your setup</WideLink> : (
        <>
          <ul className="divide-y divide-un1t-border rounded-xl border border-un1t-border px-4">
            {NEEDS.map(([Icon, label, words]) => (
              <li key={label} className="flex items-center gap-3 py-3">
                <Icon className="h-5 w-5 shrink-0 text-un1t-accent" aria-hidden="true" />
                <span><span className="block text-base font-semibold text-un1t-text">{label}</span><span className="block text-sm text-un1t-subtle">{words}</span></span>
              </li>
            ))}
          </ul>
          <p className="my-5 rounded-xl bg-un1t-surface p-4 text-sm text-un1t-subtle">
            <strong className="block font-semibold text-un1t-text">Sign in with the same email</strong>
            <span className="break-words">{user.email}</span>. We send you a new code.
          </p>
          <div className="flex flex-col gap-2">
            <a href={mine.href} className={buttonClasses({ size: 'lg', className: WIDE })}>{mine.label}</a>
            <a href={other.href} className={QUIET}>{other.short}</a>
          </div>
        </>
      )}
    </>
  )
}
