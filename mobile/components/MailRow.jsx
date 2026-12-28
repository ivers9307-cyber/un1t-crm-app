// MAIL-REFINE.1 §01 — one conversation row of the Mail surface, subject first.
// APPLOOK.4 gave each part its own line, so all of it still reads at a large
// text size on a narrow phone, and the initials the Messages rows have:
//
//   line 1 — sender (semibold) · small account tag · time (right).
//   line 2 — the SUBJECT, truncating.
//   line 3 — the snippet in grey; the ✓ (our word was last) and 📎 (real
//            stored files) ride in front of it.
//
// Unread = heavier words, a pale green wash and the green dot. Needs reply = the
// AMBER left rail ONLY; its chip is REMOVED (the rail already said it), and
// the mailbox chip row is gone too — the account shrinks to the line-1 tag,
// which ticketToInboxRow already nulls unless the caller can see 2+
// mailboxes. The one chip left is ARCHIVED (search results and the Archived
// view wear it). All of that is one lib verdict — mailRowDisplay in
// mobile/lib/mail-conversations.js — so the rail, dot, chip and tag can never
// disagree about one row.
//
// DELIBERATELY BARE: no Swipeable in here. The inbox screen wraps this with
// the archive/read gestures; the search screen renders it as-is (a swipe
// surface inside a results list would fight the keyboard dismissal). That is
// the cross-agent contract — keep the gesture OUT of this file.
//
// `onArchiveToggle`/`archiving` stay on the signature for the callers that
// have no gesture around the row: the verb is exposed as an ACCESSIBILITY
// action ("gestures are an accelerator, never the only door"), and
// `archiving` dims the row while the write is in flight.

import { View, Pressable, ActivityIndicator } from 'react-native'
import { Text } from './ui/Text'
import Avatar from './ui/Avatar'
import { Ionicons } from '@expo/vector-icons'
import { requesterLabel, mailRowTime, mailRowMarks, mailRowDisplay } from '../lib/mail-conversations'
import { splitHighlight } from '../lib/mail-search'
import { colors } from '../lib/colors'
import { chipClasses } from '../lib/ui-styles'

export default function MailRow({ row, onPress, onArchiveToggle, archiving = false, highlight }) {
  const name = requesterLabel(row)
  const time = mailRowTime(row?.last_message_at)
  const { showCheck, showClip } = mailRowMarks(row)
  const { rail, unread, chip, accountTag } = mailRowDisplay(row)
  const hasHighlight = typeof highlight === 'string' && !!highlight.trim()

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      // The archive verb without the gesture: VoiceOver/TalkBack users get it
      // off the rotor even though the visible button is gone.
      accessibilityActions={onArchiveToggle
        ? [{ name: 'archive', label: row?.archived ? 'Move to inbox' : 'Archive' }]
        : undefined}
      onAccessibilityAction={onArchiveToggle
        ? (e) => { if (e.nativeEvent.actionName === 'archive') onArchiveToggle() }
        : undefined}
      // MAIL-UNREAD.1 — unread rows carry a pale wash on top of the weight and
      // the dot; mirrors web's MailList tint.
      className={`flex-row items-start gap-3 ${unread ? 'bg-un1t-selected' : 'bg-un1t-bg'} border-b border-un1t-border px-4 py-3 active:bg-un1t-surface ${archiving ? 'opacity-50' : ''}`}
    >
      {/* Needs reply — the amber rail. The ONLY needs-reply signal on the row,
          so it is said to a screen reader too. */}
      {rail ? (
        <View accessibilityLabel="Needs reply" className="absolute left-1.5 top-3 bottom-3 w-[3px] rounded-full bg-tone-apricot-ink" />
      ) : null}
      <Avatar name={name} />
      <View className="flex-1">
        {/* Line 1 — who · which account · when. */}
        <View className="flex-row items-center">
          {unread ? (
            <View accessibilityLabel="Unread" className="w-2 h-2 rounded-full bg-un1t-accent mr-1.5" />
          ) : null}
          <Text
            className={`text-base text-un1t-text ${unread ? 'font-bold' : 'font-semibold'}`}
            numberOfLines={1}
            style={{ flexShrink: 1 }}
          >
            {name}
          </Text>
          {accountTag ? (
            <Text
              className="text-[13px] text-un1t-subtle ml-1.5"
              numberOfLines={1}
              // Audit A3 — RN Text defaults flexShrink:0, and the tag falls
              // back to the FULL address when no short label exists: uncapped
              // it collapses the spacer and clips the time on narrow phones.
              style={{ flexShrink: 1, maxWidth: '35%' }}
            >
              {accountTag}
            </Text>
          ) : null}
          <View className="flex-1" />
          {archiving ? (
            <ActivityIndicator size="small" color={colors.accent} style={{ marginLeft: 8 }} />
          ) : (
            <Text
              className={`ml-2 text-[13px] ${unread ? 'text-un1t-text font-semibold' : 'text-un1t-subtle'}`}
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {time}
            </Text>
          )}
        </View>

        {/* Line 2 — the SUBJECT (the line email has and chat does not). On the
            search screen the matched terms wear a mark via splitHighlight
            (mail-search.js, tested there). The one chip left standing is
            Archived (mailRowDisplay returns it for archived rows only). */}
        {row?.subject || chip ? (
          <View className="flex-row items-center mt-0.5">
            <Text
              className={`flex-1 text-[15px] text-un1t-text ${unread ? 'font-semibold' : 'font-medium'}`}
              numberOfLines={1}
            >
              {hasHighlight && row?.subject
                ? splitHighlight(row.subject, highlight).map((seg, i) => (
                    <Text
                      key={i}
                      className={seg.match ? 'bg-tone-mint text-tone-mint-ink' : undefined}
                    >
                      {seg.text}
                    </Text>
                  ))
                : row?.subject}
            </Text>
            {chip ? (
              <View className={`ml-2 ${chipClasses(chip.cls)}`}>
                <Text className={`text-[13px] font-medium ${chip.text}`}>{chip.label}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* Line 3 — the snippet. ✓ = our word was last; 📎 = a real stored
            file rode along. */}
        <View className="flex-row items-center mt-0.5">
          {showCheck ? (
            <Ionicons name="checkmark" accessibilityLabel="Sent" size={14} color={colors.subtle} style={{ marginRight: 4 }} />
          ) : null}
          {showClip ? (
            <Ionicons name="attach-outline" accessibilityLabel="Has a file" size={16} color={colors.subtle} style={{ marginRight: 4 }} />
          ) : null}
          <Text className="flex-1 text-[15px] text-un1t-subtle" numberOfLines={1}>
            {row?.last_message_preview || '—'}
          </Text>
        </View>
      </View>
    </Pressable>
  )
}
