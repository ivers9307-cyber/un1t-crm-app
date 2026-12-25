'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { MessageCircle } from 'lucide-react'
import { Button, useToast } from '@/components/ui'

export default function StartWhatsAppButton({ contactId, contactPhone, waPhone }) {
  const router = useRouter()
  const toast = useToast()
  const [loading, setLoading] = useState(false)
  const phone = waPhone || contactPhone

  if (!phone) return null

  async function handleClick() {
    setLoading(true)
    try {
      const res = await fetch('/api/whatsapp/conversations/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId }),
      })
      const data = await res.json()

      if (data.success && data.conversation_id) {
        router.push(`/communications/inbox?c=${data.conversation_id}`)
      } else {
        toast.error(data.error || 'Failed to start conversation')
      }
    } catch {
      toast.error('Failed to start conversation')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Button type="button" variant="secondary" size="sm" icon={MessageCircle} disabled={loading} onClick={handleClick} className="max-md:min-h-[44px]">
      {loading ? 'Opening...' : 'WhatsApp'}
    </Button>
  )
}
