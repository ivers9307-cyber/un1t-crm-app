'use client'

// Tiny client island for the "Print / Save as PDF" affordance.
// window.print() opens the browser's print dialog where the user
// picks "Save as PDF" as the destination. Combined with print:*
// Tailwind utilities elsewhere on the page, the result is a
// clean single-page document with the contract body + dual
// signature block visible.

import { Button } from '@/components/ui'
import { TOUCH } from './contracts/look'

export default function ContractPrintButton() {
  return <Button size="sm" variant="secondary" className={TOUCH} onClick={() => window.print()}>Print / Save as PDF</Button>
}
