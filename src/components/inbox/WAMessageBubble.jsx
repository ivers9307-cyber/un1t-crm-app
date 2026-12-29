// One WhatsApp message in the open thread. Display only: a reaction goes back
// to WAInbox, which sends it.
import { isServableMedia } from '@shared/whatsapp-media'
import WAMediaContent from '@/components/WAMediaContent'
import { Tag } from '@/components/ui'
import {
  Clock, CheckCheck, Check, Image as ImageIcon, FileText, Mic, AlertCircle,
} from 'lucide-react'
import { BUBBLE_TEXT, ChatBubble } from './ChatTimeline'

function MessageStatus({ status }) {
  if (status === 'failed') return <Tag tone="rose" icon={AlertCircle}>Not sent</Tag>
  const [Icon, label] = {
    read: [CheckCheck, 'Read'], delivered: [CheckCheck, 'Delivered'], sent: [Check, 'Sent'],
  }[status] || [Clock, 'Sending']
  return (
    <span className="inline-flex items-center gap-1">
      <Icon size={14} aria-hidden="true" />
      {label}
    </span>
  )
}

const TYPE_ICON = { image: ImageIcon, video: ImageIcon, document: FileText, audio: Mic }

export default function WAMessageBubble({ msg, by, sender, zone, onReact, reacting }) {
  const TypeIcon = TYPE_ICON[msg.message_type]
  return (
    <ChatBubble
      by={by}
      sender={sender}
      zone={zone}
      at={msg.sent_at || msg.created_at}
      status={msg.direction === 'outbound' && <MessageStatus status={msg.status} />}
      // C6: react to a customer message, shown on hover or focus.
      reactions={msg.direction === 'inbound' && msg.wa_message_id && (
        <span className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {['👍', '❤️', '🔥'].map(emoji => (
            <button
              key={emoji}
              type="button"
              onClick={() => onReact(msg, emoji)}
              disabled={reacting}
              className="px-0.5 text-sm leading-none opacity-60 hover:opacity-100 disabled:opacity-20"
              title="React"
            >{emoji}</button>
          ))}
        </span>
      )}
    >
      {msg.message_type === 'template' && (
        <p className="mb-1 text-xs font-semibold opacity-80">Template: {msg.template_name}</p>
      )}
      {isServableMedia(msg)
        ? <WAMediaContent message={msg} />
        : TypeIcon && <TypeIcon size={16} className="mr-1.5 inline" aria-hidden="true" />}
      {(msg.body || !isServableMedia(msg)) && <p className={BUBBLE_TEXT}>{msg.body || `[${msg.message_type}]`}</p>}
    </ChatBubble>
  )
}
