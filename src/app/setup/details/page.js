import DetailsForm from '@/components/setup/DetailsForm'
import { StepHead } from '@/components/setup/parts'
import { setupFacts } from '@/lib/my-setup'
import { after, loadSetupPage } from '../load'

export default async function SetupDetailsPage() {
  const { user, setup } = await loadSetupPage('details')
  return (
    <>
      <StepHead setup={setup} step="details" title="Check your details" />
      <DetailsForm name={user.full_name || ''} canRename={setup.canRename} facts={setupFacts(user, setup)} nextHref={after(setup, 'details')} hereBefore={setup.hereBefore} />
    </>
  )
}
