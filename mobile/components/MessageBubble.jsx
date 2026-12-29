// The chat bubble of the phone's WhatsApp and Instagram chats: grey for the
// customer, mint for Mia, plum for a colleague, dark green for you (bubbleLook),
// with the sender's name above the first of a run and the time and delivery
// under it. Template labels are WhatsApp's alone (an Instagram row has none).
// A tap shows the reactions (C6, a customer's WhatsApp message: pass onReact) or
// the thumbs (AGENT-QA.1, Mia's reply: pass onRate).

import { useState } from 'react'
import { View, Pressable } from 'react-native'
import { Text } from './ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { mediaLabel } from '../lib/inbox'
import { isServableMedia, isServableInstagramMedia } from 'shared/whatsapp-media'
import { formatInZone } from 'shared/zoned-time'
import WAMediaThumb from './WAMediaThumb'
import { bubbleLook } from '../lib/ui-styles'
import { colors } from '../lib/colors'

// C6 — same three emoji the web inbox offers.
const REACTION_EMOJI = ['👍', '❤️', '🔥']
const REACTION_NAMES = { '👍': 'thumbs up', '❤️': 'heart', '🔥': 'fire' }

const MARKS = {
  read: { icon: 'checkmark-done', label: 'Read' },
  delivered: { icon: 'checkmark-done', label: 'Delivered' },
  sent: { icon: 'checkmark', label: 'Sent' },
  failed: { icon: 'alert-circle', label: 'Failed' },
  sending: { icon: 'time-outline', label: 'Sending' },
}

/**
 * @param {object} props
 * @param {object} props.msg
 * @param {string|null} props.by      who on our side sent it (shared chatItems); null: the customer
 * @param {boolean} props.first     the first of a run by one person
 * @param {object|null} props.sender  { name, by } on the first of a run
 */
export default function MessageBubble({ msg, by, first, sender, myRating, onRate, onReact, reactingId, channel, zone }) {
  const out = msg.direction === 'outbound'
  const isAgent = by === 'mia'
  const look = bubbleLook(by)
  // The faces (a customer's message) and thumbs (Mia's) show on a tap.
  const [actionsOpen, setActionsOpen] = useState(false)
  // IG-MEDIA.3 — both channels re-host through their own media route and render
  // inline. The servable test differs per channel and is NOT interchangeable:
  // WhatsApp fetches from Meta by media id, Instagram by a CDN url, so the
  // WhatsApp test rejects every IG row. Instagram used to fall through to the
  // chip, which showed nothing at all once story mentions stopped carrying a
  // text placeholder.
  const showMedia = channel === 'instagram'
    ? isServableInstagramMedia(msg)
    : channel === 'whatsapp' && isServableMedia(msg)
  const media = !showMedia && mediaLabel(msg.message_type)
  // IG-MEDIA.4 — the stored body for an attachment with no caption is the
  // literal "[type]" placeholder, which the chip above already says in plain
  // words. Rendering both gave "📎 Story mention" with "[story_mention]" under
  // it. Show the placeholder only when nothing else stands in for the
  // attachment, so the bubble is never empty either.
  const isTypePlaceholder = msg.body === `[${msg.message_type}]`
  const bodyText = isTypePlaceholder && (media || showMedia) ? '' : msg.body
  // 'played' (voice note listened to) is the strongest read signal there
  // is — the webhook stamps read_at for it, but honour the status too so
  // the ticks read correctly even before/without that stamp.
  const isRead = Boolean(msg.read_at) || msg.status === 'read' || msg.status === 'played'
  const mark = isRead ? 'read'
    : msg.delivered_at ? 'delivered'
    : msg.status === 'sent' ? 'sent'
    : msg.status === 'failed' ? 'failed'
    : msg.status === 'delivered' ? 'delivered'
    : 'sending'
  // C6 — react to a customer message (WhatsApp only; needs the Meta id).
  const canReact = channel === 'whatsapp' && !out && !!msg.wa_message_id && !!onReact
  const canRate = isAgent && !!onRate
  const iso = msg.sent_at || msg.created_at
  const time = iso ? formatInZone(new Date(iso), zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : ''
  const tappable = canReact || canRate
  // A bubble with a picture or a link in it keeps those pressable, so it is not
  // a button itself and its actions are always on show.
  const Bubble = tappable && !showMedia ? Pressable : View
  const press = Bubble === Pressable
    ? { onPress: () => setActionsOpen(o => !o), accessibilityRole: 'button', accessibilityHint: canReact ? 'Shows reactions' : 'Shows good and bad reply', accessibilityState: { expanded: actionsOpen } }
    : {}
  const showActions = tappable && (actionsOpen || showMedia || !!myRating)

  return (
    <View className={`${first ? 'mt-3.5' : 'mt-1'} ${out ? 'items-end' : 'items-start'}`}>
      {sender ? (
        <View className="mx-1.5 mb-1 flex-row items-center gap-1">
          {isAgent ? <Ionicons name="sparkles" size={14} color={look.icon} /> : null}
          <Text className={`text-[14px] font-semibold ${by === 'you' ? 'text-un1t-subtle' : look.quiet}`}>{sender.name}</Text>
        </View>
      ) : null}
      <Bubble {...press} className={`max-w-[82%] rounded-[18px] px-3.5 py-2.5 ${look.box}`}>
        {msg.template_name && (
          <Text className={`text-[13px] mb-1 ${look.quiet}`}>
            Template · {msg.template_name}
          </Text>
        )}
        {showMedia && (
          <View className={bodyText ? 'mb-1' : ''}>
            <WAMediaThumb msg={msg} channel={channel} />
          </View>
        )}
        {media && (
          <View className={`flex-row items-center ${bodyText ? 'mb-0.5' : ''}`}>
            <Ionicons name={media.icon} size={16} color={look.icon} />
            <Text className={`shrink text-[15px] ml-1.5 ${look.quiet}`}>{media.label}</Text>
          </View>
        )}
        {bodyText ? (
          <Text className={`text-[16px] leading-[22px] ${look.text}`}>{bodyText}</Text>
        ) : (!media && !showMedia) ? (
          <Text className={`text-[16px] ${look.text}`}>—</Text>
        ) : null}
      </Bubble>
      <View className="mx-1.5 mt-[3px] flex-row items-center gap-1">
        <Text className="text-[13px] text-un1t-subtle">{time}</Text>
        {out ? (
          <>
            <Ionicons
              name={MARKS[mark].icon}
              size={15}
              color={mark === 'read' ? colors.accent : mark === 'failed' ? colors.danger : colors.subtle}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
            <Text className={`text-[13px] ${mark === 'failed' ? 'text-un1t-danger' : 'text-un1t-subtle'}`}>{MARKS[mark].label}</Text>
          </>
        ) : null}
      </View>
      {showActions && canReact ? (
        <View className="flex-row items-center">
          {REACTION_EMOJI.map(emoji => (
            <Pressable
              key={emoji}
              onPress={() => { setActionsOpen(false); onReact(msg, emoji) }}
              disabled={reactingId === msg.id}
              accessibilityRole="button"
              accessibilityLabel={`React with ${REACTION_NAMES[emoji]}`}
              className="h-[44px] w-[44px] items-center justify-center"
            >
              <Text className={`text-[20px] ${reactingId === msg.id ? 'opacity-20' : ''}`} allowFontScaling={false}>{emoji}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {/* Thumbs on Mia's replies: ratings land on the agent quality list. */}
      {showActions && canRate ? (
        <View className="flex-row items-center">
          {[['up', 'Good reply', colors.accent], ['down', 'Bad reply', colors.danger]].map(([way, label, on]) => (
            <Pressable
              key={way}
              onPress={() => onRate(msg, way)}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected: myRating === way }}
              className="h-[44px] w-[44px] items-center justify-center"
            >
              <Ionicons name={myRating === way ? `thumbs-${way}` : `thumbs-${way}-outline`} size={19} color={myRating === way ? on : colors.subtle} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  )
}

/** "Yesterday", above the first message of each day. */
export function ChatDay({ children }) {
  return <Text className="mb-1 mt-4 text-center text-[14px] font-semibold text-un1t-subtle">{children}</Text>
}
