// STAFFARCH.1 — "Archive Sam from North?": lists the shifts they come off, then
// does it on a yes.
import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Text } from './ui/Text'
import { Button, Modal, Notice } from './ui'
import { sdk } from '../lib/sdk'
import { archivedMessage, shiftLine } from '../lib/staff-archive'
import { colors } from '../lib/colors'

const SHOWN = 5

export default function ArchiveStaffModal({ staff, studio, onClose, onDone }) {
  const [plan, setPlan] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)

  useEffect(() => {
    let live = true
    sdk.staff.archivePlan(staff.id, studio.id).then((res) => {
      if (!live) return
      if (res.success) setPlan(res.data)
      else setError(res.error || 'Their shifts could not be checked. Try again.')
    })
    return () => { live = false }
  }, [staff.id, studio.id])

  async function run() {
    if (sending.current) return // two quick taps
    sending.current = true
    setBusy(true)
    setError(null)
    const res = await sdk.staff.archive(staff.id, studio.id)
    sending.current = false
    setBusy(false)
    if (!res.success) { setError(res.error || 'That did not work. Try again.'); return }
    onDone(archivedMessage(staff.full_name, studio.name, res.data, res.warning))
  }

  const shifts = plan?.shifts || []
  return (
    <Modal
      open
      onClose={onClose}
      dismissable={!busy}
      title={`Archive ${staff.full_name} from ${studio.name}?`}
      footer={(
        <>
          <Button variant="secondary" label="Cancel" disabled={busy} onPress={onClose} />
          <Button variant="danger" label="Archive" loading={busy} disabled={!plan} onPress={run} />
        </>
      )}
    >
      <View className="gap-3">
        {!plan && !error && <ActivityIndicator color={colors.accent} accessibilityLabel="Checking their shifts" />}
        {plan && (
          <>
            <Text className="text-[15px] text-un1t-text">
              {plan.last_studio
                ? 'This is their only studio, so they are signed out of the CRM and the app, and their door access stops.'
                : `They lose access to ${studio.name} and its doors. Their other studios stay as they are.`}
            </Text>
            {shifts.length > 0 ? (
              <View>
                <Text className="text-[15px] font-semibold text-un1t-text">
                  They come off {shifts.length === 1 ? 'this shift' : `these ${shifts.length} shifts`}, which will need cover:
                </Text>
                {shifts.slice(0, SHOWN).map((s, i) => (
                  <Text key={`${s.date}-${s.start_time}-${i}`} className="mt-1 text-[15px] text-un1t-text">{shiftLine(s)}</Text>
                ))}
                {shifts.length > SHOWN && <Text className="mt-1 text-[15px] text-un1t-text">And {shifts.length - SHOWN} more.</Text>}
              </View>
            ) : <Text className="text-[15px] text-un1t-text">They have no coming shifts here.</Text>}
            <Text className="text-[15px] text-un1t-subtle">Past shifts, pay, leave and contracts are kept. You can restore them at any time.</Text>
          </>
        )}
        {error && <Notice tone="rose">{error}</Notice>}
      </View>
    </Modal>
  )
}
