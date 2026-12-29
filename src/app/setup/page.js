import SetupHome from '@/components/setup/SetupHome'
import { loadSetupPage } from './load'

export default async function SetupPage() {
  const { user, setup } = await loadSetupPage()
  return <SetupHome firstName={String(user.full_name || '').trim().split(/\s+/)[0] || 'there'} setup={setup} />
}
