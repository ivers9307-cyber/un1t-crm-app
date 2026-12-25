'use client'

// AUTH.1 — "Override password" entry point on the contact detail
// page. Only renders for contacts with a linked CRM auth account
// (contacts.user_id IS NOT NULL) AND for masters/owners.
//
// Server-side page passes `canShow` after evaluating both conditions
// — keeps the role check authoritative on the server. This component
// just toggles the modal.

import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui'
import { TOUCH } from '@/components/contact/profile-ui'
import PasswordOverrideModal from './PasswordOverrideModal'

export default function MemberPasswordOverrideButton({ contactId, contactLabel }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        icon={ShieldAlert}
        onClick={() => setOpen(true)}
        className={TOUCH}
        title="Set a new password for this member's CRM login"
      >
        Override password
      </Button>
      <PasswordOverrideModal
        open={open}
        onClose={() => setOpen(false)}
        targetType="member"
        targetId={contactId}
        targetLabel={contactLabel}
      />
    </>
  )
}
