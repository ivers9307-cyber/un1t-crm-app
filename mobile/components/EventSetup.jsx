// EVENTFORM.APP — an event's own page: where it stands with the public, "Put on
// sale" with its check first, and the details with Edit. Rules and words are
// lib/event-form.js; the server decides again whether it may go on sale.
import { useRef, useState } from 'react'
import { Linking, Pressable, Share, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Text } from './ui/Text'
import Button from './ui/Button'
import Modal from './ui/Modal'
import Notice from './ui/Notice'
import SectionTitle from './ui/SectionTitle'
import { saleCard, saleConfirmLines, saveErrorText, setupRows, warningText } from '../lib/event-form'
import { publishMyEvent, updateEvent } from '../lib/event-form-api'
import { colors } from '../lib/colors'

export function EventSaleCard({ setup, today, pageUrl, locationId, onChanged }) {
  const card = saleCard(setup, { today })
  const inFlight = useRef(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [warning, setWarning] = useState(null)

  async function putOnSale() {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const res = setup.mine ? await publishMyEvent(setup.id) : await updateEvent(setup.id, { active: true }, { locationId })
      if (res?.success !== true) { setError(saveErrorText(res)); return }
      setWarning(warningText(res))
      setAsking(false)
      await onChanged()
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <View className="mb-4 rounded-2xl bg-un1t-selected p-4">
      <Text className="text-section font-semibold text-un1t-text">{card.title}</Text>
      <Text className="mt-1 text-[15px] text-un1t-text">{card.body}</Text>
      {warning ? <Notice tone="apricot" className="mt-3">{warning}</Notice> : null}
      {card.canPutOnSale ? <Button size="lg" label="Put on sale" onPress={() => { setError(null); setAsking(true) }} className="mt-3" /> : null}
      {card.canShare && pageUrl ? (
        <View className="mt-3 flex-row gap-2">
          <Button className="flex-1" label="Share the link" onPress={() => Share.share({ message: pageUrl })} icon={<Ionicons name="share-outline" size={18} color={colors.bg} />} />
          <Button className="flex-1 !bg-un1t-bg" variant="secondary" label="Open the page" onPress={() => Linking.openURL(pageUrl)} />
        </View>
      ) : null}
      <Modal open={asking} onClose={() => setAsking(false)} dismissable={!busy} title="Put this on sale?">
        {saleConfirmLines(setup).map((line, i) => (
          <Text key={line} className={`text-row text-un1t-text ${i ? 'mt-1' : 'font-semibold'}`}>{line}</Text>
        ))}
        <Text className="mt-3 text-[15px] text-un1t-subtle">Anyone with the link can book straight away.</Text>
        {error ? <Notice tone="rose" className="mt-3">{error}</Notice> : null}
        <Button size="lg" label="Put on sale" onPress={putOnSale} loading={busy} className="mt-4" />
        <Button size="lg" variant="secondary" label="Not yet" onPress={() => setAsking(false)} disabled={busy} className="mt-2" />
      </Modal>
    </View>
  )
}

export function EventDetailsList({ setup, onEdit }) {
  return (
    <View className="mb-4">
      <SectionTitle className="min-h-[44px]" right={(
        <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel="Edit the event" className="min-h-[44px] min-w-[44px] items-end justify-center active:opacity-60">
          <Text className="text-row font-medium text-un1t-accent">Edit</Text>
        </Pressable>
      )}>Details</SectionTitle>
      {setupRows(setup).map((r, i) => (
        <View key={r.label} className={`min-h-[48px] flex-row items-center gap-4 py-2.5 ${i ? 'border-t border-un1t-border' : ''}`}>
          <Text className="text-[15px] text-un1t-subtle">{r.label}</Text>
          <Text className="flex-1 text-right text-row text-un1t-text">{r.value}</Text>
        </View>
      ))}
    </View>
  )
}
