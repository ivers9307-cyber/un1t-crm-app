// Shared chat bubble for the mobile messaging threads (WhatsApp +
// Instagram). Channel-agnostic: renders direction, the Mia tag on
// agent-sourced replies, template labels (WhatsApp only — IG rows just
// never carry template_name), media-type chips, delivery ticks, the
// 👍❤️🔥 react row on inbound WhatsApp messages (C6 — pass onReact),
// and the 👍👎 quality row on agent replies (AGENT-QA.1).

import { View, Pressable } from 'react-native'
import { Text } from './ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { mediaLabel } from '../lib/inbox'
import { isServableMedia, isServableInstagramMedia } from 'shared/whatsapp-media'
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

export default function MessageBubble({ msg, myRating, onRate, onReact, reactingId, channel }) {
  const out = msg.direction === 'outbound'
  const isAgent = msg.source === 'agent'
  const look = bubbleLook({ direction: msg.direction, byMia: isAgent })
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
  const time = msg.created_at
    ? new Date(msg.created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : ''
  return (
    <>
      <View className={`flex-row mb-2 ${out ? 'justify-end' : 'justify-start'}`}>
        <View className={`max-w-[82%] px-3.5 py-2.5 rounded-2xl ${look.box}`}>
          {isAgent && (
            <View className="flex-row items-center mb-1">
              <Ionicons name="sparkles" size={13} color={look.icon} />
              <Text className={`text-[13px] ml-1 font-semibold ${look.quiet}`}>Mia</Text>
            </View>
          )}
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
            <Text className={`text-row ${look.text}`}>{bodyText}</Text>
          ) : (!media && !showMedia) ? (
            <Text className={`text-row ${look.text}`}>—</Text>
          ) : null}
          <View className="flex-row items-center justify-end mt-1">
            {/* C6 — react to a customer message (👍 ❤️ 🔥); the route logs
                a thread row that shows on the next refresh, like web. */}
            {canReact && (
              <View className="flex-row items-center mr-auto -ml-3">
                {REACTION_EMOJI.map(emoji => (
                  <Pressable
                    key={emoji}
                    onPress={() => onReact(msg, emoji)}
                    disabled={reactingId === msg.id}
                    accessibilityRole="button"
                    accessibilityLabel={`React with ${REACTION_NAMES[emoji]}`}
                    hitSlop={{ top: 6, bottom: 6 }}
                    className="h-8 w-[44px] items-center justify-center"
                  >
                    <Text className={`text-[15px] ${reactingId === msg.id ? 'opacity-20' : 'opacity-60'}`} allowFontScaling={false}>
                      {emoji}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            {out && !isAgent && msg.sender_name ? (
              <Text className={`shrink text-[13px] font-semibold mr-1.5 ${look.quiet}`} numberOfLines={1}>{msg.sender_name}</Text>
            ) : null}
            <Text className={`text-[13px] ${look.quiet}`}>{time}</Text>
            {out && (
              <Ionicons
                name={MARKS[mark].icon}
                accessibilityLabel={MARKS[mark].label}
                size={15}
                color={mark === 'read' ? look.tickRead : mark === 'failed' ? look.tickFailed : look.tick}
                style={{ marginLeft: 4 }}
              />
            )}
          </View>
        </View>
      </View>
      {/* Thumbs on agent replies — ratings land on the agent analytics
          quality list, same loop as the web inbox. */}
      {isAgent && onRate && (
        <View className="flex-row justify-end items-center mb-2 -mt-1">
          <Pressable
            onPress={() => onRate(msg, 'up')}
            accessibilityRole="button"
            accessibilityLabel="Good reply"
            accessibilityState={{ selected: myRating === 'up' }}
            hitSlop={{ top: 6, bottom: 6 }}
            className="h-8 w-[44px] items-center justify-center"
          >
            <Ionicons
              name={myRating === 'up' ? 'thumbs-up' : 'thumbs-up-outline'}
              size={17}
              color={myRating === 'up' ? colors.accent : colors.subtle}
            />
          </Pressable>
          <Pressable
            onPress={() => onRate(msg, 'down')}
            accessibilityRole="button"
            accessibilityLabel="Bad reply"
            accessibilityState={{ selected: myRating === 'down' }}
            hitSlop={{ top: 6, bottom: 6 }}
            className="h-8 w-[44px] items-center justify-center"
          >
            <Ionicons
              name={myRating === 'down' ? 'thumbs-down' : 'thumbs-down-outline'}
              size={17}
              color={myRating === 'down' ? colors.danger : colors.subtle}
            />
          </Pressable>
        </View>
      )}
    </>
  )
}
