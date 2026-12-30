import { notFound } from 'next/navigation'
import PolicyViewTracker from '@/components/PolicyViewTracker'
import AgreeForm from '@/components/setup/AgreeForm'
import { StepHead, WideLink } from '@/components/setup/parts'
import { getPolicyBySlug } from '@/lib/policies'
import { agreementWords } from '@/lib/policy-agreements'
import { after, loadSetupPage } from '../../load'

export default async function SetupPolicyPage({ params }) {
  const { slug } = await params
  const { user, setup } = await loadSetupPage('policies')
  const mine = setup.policies.find((p) => p.slug === slug)
  if (!mine) notFound()
  const policy = await getPolicyBySlug(slug, user)
  const version = policy?.current_version
  if (!version) notFound()
  const agreed = version.id === mine.version_id && mine.agreed_at
  const nextOne = setup.policies.find((p) => p.slug !== slug && !p.agreed_at)
  const nextHref = nextOne ? `/setup/policies/${nextOne.slug}` : after(setup, 'policies')
  return (
    <>
      <StepHead setup={setup} step="policies" title={policy.title} lead={`Version ${version.version_number}`} back="/setup/policies" backLabel="Our policies" />
      <PolicyViewTracker slug={slug} body={version.body_markdown} />
      {agreed
        ? <div className="mt-8"><WideLink href={nextHref}>Continue</WideLink></div>
        : <AgreeForm key={version.id} slug={slug} versionId={version.id} words={agreementWords(policy)} nextHref={nextHref} />}
    </>
  )
}
