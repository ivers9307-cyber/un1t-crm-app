'use client'

// ContactsHeaderActions — buttons that sit next to the page title
// on /contacts. Lives in a client component because the Import
// wizard is a stateful modal — would otherwise force the whole
// page to be a client component.
//
// `locations` (master sees all) is threaded into the wizard so the
// Step 1 dropdown can pick a target studio. `defaultLocationId` is
// the current active location.

import { useState } from 'react'
import Link from 'next/link'
import { Plus, Upload, History } from 'lucide-react'
import { Button } from '@/components/ui'
import ContactImportWizard from './ContactImportWizard'

export default function ContactsHeaderActions({
  canCreate,
  canImport,
  locations = [],
  defaultLocationId = null,
}) {
  const [importOpen, setImportOpen] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canImport && (
        <>
          <Button as={Link} variant="secondary" icon={History} href="/contacts/imports" title="View past CSV import batches">
            Imports
          </Button>
          <Button variant="secondary" icon={Upload} onClick={() => setImportOpen(true)}>Import contacts</Button>
        </>
      )}
      {canCreate && <Button as={Link} icon={Plus} href="/contacts/new">New contact</Button>}
      {importOpen && (
        <ContactImportWizard
          onClose={() => setImportOpen(false)}
          locations={locations}
          defaultLocationId={defaultLocationId}
        />
      )}
    </div>
  )
}
