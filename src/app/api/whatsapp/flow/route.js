// WhatsApp Flow data-exchange endpoint. The body is always encrypted; we decrypt
// it, dispatch to the handler, and return the encrypted base64 as text/plain.
// 421 on decrypt failure tells Meta to re-fetch our public key. This route is
// intentionally unauthenticated at the session layer (exempted in
// scripts/check-route-guards.mjs): the caller is Meta, not a signed-in person.
//
// WHO MAY ASK is Meta's signature, not the encryption: the encryption keeps
// the exchange private, it does not say who is asking. Meta signs every Flow
// request with the app secret (X-Hub-Signature-256 over the raw body), exactly
// as it signs a webhook, so the signature is checked first, with the webhook's
// own helper and secret (src/app/api/webhooks/whatsapp/route.js), before
// anything is decrypted or read. A wrong or missing signature answers 432,
// Meta's code for it.
import { decryptFlowRequest, encryptFlowResponse } from '@/lib/whatsapp-flow/crypto.js'
import { verifyMetaSignature } from '@/lib/webhook-auth'
import { handleDataExchange } from '@/lib/whatsapp-flow/handler.js'
import { resolveFlowConfigByToken } from '@/lib/whatsapp-flow/config.js'
import { createServerClient } from '@/lib/supabase'

export async function POST(request) {
  const privateKey = process.env.WHATSAPP_FLOW_PRIVATE_KEY
  if (!privateKey) return new Response('Server misconfigured', { status: 500 })

  // The raw body first: the signature is over the exact bytes Meta sent.
  const rawBody = await request.text()
  const appSecret = process.env.WHATSAPP_APP_SECRET
  if (!appSecret) {
    // Unlike the webhook this does not refuse: a customer is waiting inside
    // the Flow, and refusing here would break every Flow until the secret is
    // set. It answers as it always has and says so loudly instead.
    console.error('[security] WHATSAPP_APP_SECRET is not set: WhatsApp Flow requests are NOT signature-checked.')
  } else {
    const result = verifyMetaSignature(rawBody, request.headers.get('x-hub-signature-256'), appSecret)
    if (!result.ok) {
      console.warn(`[wa-flow] request rejected: ${result.reason}`)
      return new Response('Invalid signature', { status: 432 })
    }
  }

  let body
  try { body = JSON.parse(rawBody) } catch { return new Response('Bad request', { status: 400 }) }

  let decrypted
  try {
    decrypted = decryptFlowRequest(privateKey, body)
  } catch (e) {
    console.error('[wa-flow] decrypt failed:', e.message)
    return new Response('Failed to decrypt', { status: 421 })
  }

  const { decryptedBody, aesKeyBuffer, initialVectorBuffer } = decrypted
  try {
    const db = createServerClient()
    const { contact, locationId, config } = await resolveFlowConfigByToken(db, decryptedBody.flow_token)
    const responseObject = await handleDataExchange(db, { decryptedBody, contact, locationId, config })
    const encrypted = encryptFlowResponse(responseObject, aesKeyBuffer, initialVectorBuffer)
    return new Response(encrypted, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  } catch (e) {
    console.error('[wa-flow] handler error:', e.message)
    const encrypted = encryptFlowResponse(
      { screen: 'DAY', data: { days: [], path: 'class', error_message: 'Something went wrong. Please try again.' } },
      aesKeyBuffer, initialVectorBuffer,
    )
    return new Response(encrypted, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }
}
