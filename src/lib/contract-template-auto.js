// ONBOARD.4 — the two ways the database refuses a template's `auto_for` (mig
// 938), in the operator's words. null = some other error, or none.
import { NextResponse } from 'next/server'

export function autoForRefusal(error) {
  const text = `${error?.message || ''} ${error?.details || ''}`
  if (error?.code === '23505' && text.includes('contract_templates_one_auto_for')) {
    return NextResponse.json({ success: false, error: 'Another active template is already used for these people. Open that one and set it to nobody first.' }, { status: 409 })
  }
  if (error?.code === '23514' && text.includes('contract_templates_auto_for_check')) {
    return NextResponse.json({ success: false, error: 'This template cannot be used for those people: its employment type does not match.' }, { status: 400 })
  }
  return null
}
