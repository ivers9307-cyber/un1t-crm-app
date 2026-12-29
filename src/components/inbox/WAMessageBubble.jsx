// One WhatsApp message in the open thread. Display only: a reaction goes back
// to WAInbox, which sends it.
import { isServableMedia } from '@shared/whatsapp-media'
import WAMediaContent from '@/components/WAMediaContent'
import { Tag } from '@/components/ui'
import {
  Clock, CheckCheck, Check, Image as ImageIcon, FileText, Mic, AlertCircle, Sparkles,
} from 'lucide-react'
import { bubbleClasses, BUBBLE_META } from './styles'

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

export default function WAMessageBubble({ msg, onReact, reacting }) {
  const outbound = msg.direction === 'outbound'
  // source 'agent' is Mia (AGENT_MESSAGE_SOURCE); every other outbound row was
  // sent by a person here or by the studio itself. The GET names the person
  // (`sender_name`: "You", or a colleague's first name; LIVECHAT.1).
  const isAgentMsg = outbound && msg.source === 'agent'
  const TypeIcon = TYPE_ICON[msg.message_type]
  return (
    <div className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}>
      <div className={`group text-un1t-text ${bubbleClasses(isAgentMsg ? 'mia' : outbound ? 'staff' : 'customer')}`}>
        {msg.message_type === 'template' && (
          <p className="mb-1 text-xs font-semibold text-un1t-subtle">Template: {msg.template_name}</p>
        )}
        {isServableMedia(msg)
          ? <WAMediaContent message={msg} />
          : TypeIcon && <TypeIcon size={16} className="mr-1.5 inline" aria-hidden="true" />}
        {(msg.body || !isServableMedia(msg)) && (
          <p className="whitespace-pre-wrap break-words text-[15px] leading-normal [overflow-wrap:anywhere]">{msg.body || `[${msg.message_type}]`}</p>
        )}
        <div className={BUBBLE_META}>
          {/* C6: react to a customer message, shown on hover or focus. */}
          {msg.direction === 'inbound' && msg.wa_message_id && (
            <span className="mr-auto flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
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
          {outbound && (isAgentMsg
            ? <span className="inline-flex items-center gap-1 font-semibold text-mia"><Sparkles size={13} aria-hidden="true" />Mia</span>
            : <span className="font-semibold">{msg.sender_name || 'Studio'}</span>)}
          <span>{new Date(msg.sent_at || msg.created_at).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })}</span>
          {outbound && <MessageStatus status={msg.status} />}
        </div>
      </div>
    </div>
  )
}
