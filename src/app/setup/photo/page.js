import PhotoForm from '@/components/setup/PhotoForm'
import { StepHead } from '@/components/setup/parts'
import { after, loadSetupPage } from '../load'

const LEAD = {
  waiting: 'Your manager is checking it. You can still choose another.',
  again: 'We could not use the last one. Please take another.',
  ok: 'Your photo is accepted. A new one is checked again.',
}

export default async function SetupPhotoPage() {
  const { user, setup } = await loadSetupPage('photo')
  return (
    <>
      <StepHead setup={setup} step="photo" title="Add your photo" lead={LEAD[setup.photoState] || (setup.hereBefore ? 'Your team sees it on the rota. Your manager checks that it is clear.' : 'Your studio doors can be turned on once your manager has checked it. Your team sees it on the rota.')} />
      {setup.photoState !== 'ok' && (
        <ul className="list-disc space-y-1 pl-5 text-base text-un1t-text">
          <li>Just you, head and shoulders</li>
          <li>Facing the camera, in good light</li>
          <li>Nothing covering your face, and no filter</li>
        </ul>
      )}
      <PhotoForm url={user.avatar_url || null} state={setup.photoState} nextHref={after(setup, 'photo')} laterHref={setup.hereBefore ? '/' : undefined} />
    </>
  )
}
