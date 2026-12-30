import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { Tag } from '@/components/ui'
import { StepHead, WideLink } from '@/components/setup/parts'
import { after, loadSetupPage } from '../load'

export default async function SetupPoliciesPage() {
  const { setup } = await loadSetupPage('policies')
  if (!setup.policies.length) redirect('/setup')
  const next = setup.policies.find((p) => !p.agreed_at)
  return (
    <>
      <StepHead setup={setup} step="policies" title="Our policies" lead="Open each one and read it. The button is at the end." />
      <ul className="divide-y divide-un1t-border rounded-xl border border-un1t-border px-4">
        {setup.policies.map((p) => (
          <li key={p.id}>
            <Link href={`/setup/policies/${p.slug}`} className="flex min-h-[64px] items-center gap-3 py-3">
              <span className="min-w-0 flex-1 text-base font-semibold text-un1t-text">{p.title}</span>
              <Tag tone={p.agreed_at ? 'mint' : 'apricot'}>{p.agreed_at ? 'Done' : 'To read'}</Tag>
              <ChevronRight className="h-5 w-5 shrink-0 text-un1t-muted" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      <p className="my-5 text-sm text-un1t-subtle">None of these switches on location. The app asks you about that separately.</p>
      <WideLink href={next ? `/setup/policies/${next.slug}` : after(setup, 'policies')}>{next ? `Read: ${next.title}` : 'Continue'}</WideLink>
    </>
  )
}
