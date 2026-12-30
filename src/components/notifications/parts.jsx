'use client'
// What the two tabs of /notifications share.
import Link from 'next/link'
import { PenLine } from 'lucide-react'
import { Button, Tabs } from '@/components/ui'

export const NotificationTabs = ({ activeId }) => (
  <Tabs label="Notifications" activeId={activeId} tabs={[
    { id: 'mine', label: 'For me', href: '/notifications' },
    { id: 'sent', label: 'Sent', href: '/notifications?tab=sent' },
  ]} />
)

export const WriteButton = () => <Button as={Link} href="/notifications/write" icon={PenLine}>Write a message</Button>

export const PAGE_WRAP = 'mx-auto max-w-5xl px-4 py-5 md:px-7'
export const TIME = { hour: '2-digit', minute: '2-digit', hour12: false }

/** The next page of a list, or an Error in words for the screen. */
export async function loadPage(url) {
  const res = await fetch(url).then((r) => r.json()).catch(() => null)
  if (!res?.success) throw new Error(res?.error || 'Could not load more. Try again.')
  return res.data
}
