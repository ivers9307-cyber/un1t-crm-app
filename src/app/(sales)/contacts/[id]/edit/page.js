// /contacts/[id]/edit — manager+ edit form. Pre-populates the
// shared ContactForm with the existing row.
//
// ROLEUI.1 — every gate is judged at the CONTACT's location, the location the
// form's PUT /api/contacts/[id] acts on (MANAGER_ROLES there, since
// ROLESWEEP.1c/.2). It used to read user.role and hasPermission(user, …),
// both the ACTIVE studio's, so it opened a form the PUT would refuse and
// refused one the PUT would take. The contact page's Edit link asks the same
// question (canOpenContactEditor), so the link and the page agree.

import { notFound, redirect } from 'next/navigation'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { canWriteContact, canOpenContactEditor } from '@/lib/contact-page-gates'
import { studiosOfContact } from '@/lib/contact-studios'
import ContactForm from '@/components/ContactForm'
import { PageHeader } from '@/components/ui'

export const dynamic = 'force-dynamic'

export default async function EditContactPage(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const db = createServerClient()
  const { data: contact } = await db
    .from('contacts')
    .select('*')
    .eq('id', params.id)
    .single()
  if (!contact) notFound()

  // ORGCONTACTS.4 (decision 4) — the PUT's own decision: a manager at the
  // contact's primary studio, or a manager with Contacts at a studio the
  // person has a relationship with (contact_studios); the page's feature gate
  // (`contacts`) rides inside canOpenContactEditor. Anyone else is sent back.
  const rel = await studiosOfContact(db, contact.id)
  const relationshipStudioIds = rel.ok ? rel.rows.map((r) => r.location_id) : []
  if (!canWriteContact(user, contact.location_id, relationshipStudioIds)) redirect(`/contacts/${contact.id}`)
  if (!canOpenContactEditor(user, contact.location_id, relationshipStudioIds)) redirect('/')

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <PageHeader title="Edit contact" context={contact.name} />
      <ContactForm contact={contact} onCancelHref={`/contacts/${contact.id}`} />
    </div>
  )
}
