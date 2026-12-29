import DetailsForm from '@/components/setup/DetailsForm'
import { StepHead } from '@/components/setup/parts'
import { jobTitleOf } from '@/lib/job-positions'
import { formatRecordDay } from '@/lib/record-time'
import { after, loadSetupPage } from '../load'

const KIND = { fte: 'Employee', contractor: 'Contractor', casual: 'Casual' }

export default async function SetupDetailsPage() {
  const { user, setup } = await loadSetupPage()
  const facts = [
    ['Email', user.email],
    ['Job', jobTitleOf(setup.position)],
    ['Studio', setup.studio],
    ['Working as', KIND[setup.employmentType]],
    ['Start date', setup.start && formatRecordDay(setup.start, null, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })],
  ].filter(([, words]) => words)
  return (
    <>
      <StepHead setup={setup} step="details" title="Check your details" />
      <DetailsForm name={user.full_name || ''} canRename={setup.canRename} facts={facts} nextHref={after(setup, 'details')} />
    </>
  )
}
