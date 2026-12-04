import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { anthropicMessages } from '@/lib/anthropic'
import { recordUsage } from '@/lib/usage'
import { getAssistantCapStatus } from '@/lib/usage-caps'
import { todayStrIn, zoneOfLocation } from '@/lib/location-time'
import { fetchScheduledShiftRows } from '@/lib/report-generator'
import { RATE_REPORT_VIEWER_ROLES } from '@/lib/report-access'
import { shiftHours } from '@/lib/payroll'
import { SYSTEM_PROMPT, TOOLS } from '@/lib/assistant-prompt'
import { isBridgedTool, runAssistantTool, allowedBridgedToolDefinitions } from '@/lib/assistant/tool-bridge'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { validateBody } from '@/lib/validate'
import { MANAGER_ROLES, ADMIN_ROLES } from '@/lib/schemas'
import { reportPeriodError } from '@/lib/report-period'
import { appPagePath } from '@/lib/urlish'
import {
  splitSSEEvents,
  initTurn,
  applyAnthropicEvent,
  finalizeTurn,
  encodeClientEvent,
} from '@/lib/assistant-stream'
import { normaliseChatTurns } from '@/lib/assistant-turns'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Streaming a tool-loop turn can run longer than the default; give it
// the same headroom as the heavier crons.
export const maxDuration = 60

const ChatRequestSchema = z.object({
  // Anthropic messages array — content can be string or block array, both valid.
  messages: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.union([z.string(), z.array(z.unknown())]),
  })).min(1).max(200),
  // ASSIST-STREAM.1 — opt-in token streaming. When true the route
  // returns text/event-stream; when absent/false it returns the legacy
  // buffered JSON (kept as the client's automatic fallback).
  stream: z.boolean().optional(),
  // userContext is informational only — server overwrites role/locationId/userId
  // from the trusted session in the handler.
  userContext: z.object({
    currentPage: z.string().max(2000).optional(),
  }).passthrough().optional(),
})

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages'
const ASSISTANT_MODEL = 'claude-sonnet-4-20250514'
const MAX_TOOL_ITERATIONS = 5

// ASSISTREG.2 — role-based permissions for the tools that are still LOCAL to
// this route. Every other tool the assistant offers now comes from
// src/lib/agent-tools/ through the bridge, and carries its OWN gate (role at
// the studio AND the permission key the equivalent screen needs) — see
// src/lib/assistant/tool-bridge.js. The flat tiers below judged role alone,
// which is why a manager or head coach could search contacts here without
// holding Contacts.
//
// 'all' = any role, 'manager' = owner/manager/head_coach, 'admin' = owner/manager only
const TOOL_PERMISSIONS = {
  navigate_user:   'all',
  generate_report: 'manager',
}

function checkToolPermission(toolName, role) {
  const level = TOOL_PERMISSIONS[toolName] || 'admin'
  if (level === 'all') return true
  if (level === 'manager') return MANAGER_ROLES.includes(role)
  if (level === 'admin') return ADMIN_ROLES.includes(role)
  return false
}

// Execute a tool call against the CRM.
//
// SECURITY (H2, 2026-06 platform audit): every tool runs through
// createServerClient() (service role → BYPASSES RLS), so app-layer
// scoping to context.locationId — the server-trusted active location,
// never client input — is the only thing confining the assistant to the
// caller's tenant. Tenant-data reads/writes below are scoped accordingly;
// see route.test.js for the regression guards.
export async function executeTool(toolName, input, context) {
  const db = createServerClient()
  const { locationId, role } = context

  // ASSISTREG.2 — a bridged tool runs the registry body, behind the registry's
  // own gate, at the session's active location. Before the tier check below,
  // because these tools are not gated by the tier map at all.
  if (isBridgedTool(toolName)) {
    return runAssistantTool(toolName, input, { db, user: context.user })
  }

  // Server-side permission check
  if (!checkToolPermission(toolName, role)) {
    return { error: `Permission denied: your role (${role}) does not have access to this action. Please ask a manager or owner for help.` }
  }

  switch (toolName) {
    case 'navigate_user': {
      // input.path is handed to the client, which router.push()es it. The
      // model chose it, and text a customer typed can reach the model, so it
      // is held to a page of this app (appPagePath: this origin however a
      // browser reads the path, and one of the app's own route folders). The
      // assistant bubble repeats the same check before it navigates.
      const p = appPagePath(input.path)
      if (!p) {
        return { error: 'navigate_user: path must be a page of this app, as an internal path starting with "/"' }
      }
      return { action: 'navigate', path: p, reason: input.reason }
    }

    case 'generate_report': {
      if (!locationId) return { error: 'No active location for this action.' }
      // RANGEVALID.1 — the model supplies the period; hold it to the Reporting
      // tab's rule (real dates, in order, at most 366 days), before any read. It
      // went straight to the shift read: 2026-02-30 came back as Postgres's text,
      // and a reversed period as a report of zero hours ("nobody worked").
      const periodError = reportPeriodError(input.period_start, input.period_end)
      if (periodError) return { error: periodError }
      // We can't easily call /api/schedule/reports internally with the
      // caller's auth context, so generate the report inline here.
      const reportType = input.report_type
      const periodStart = input.period_start
      const periodEnd = input.period_end

      if (reportType === 'staff_hours') {
        // RETIRE-SHIFTS-MIRROR.3 — reads shift_assignments+shift_blocks now.
        const { rows: shifts, error: shiftsError } = await fetchScheduledShiftRows(db, { locationId, periodStart, periodEnd })
        if (shiftsError) return { error: shiftsError }
        // AGENTROSTER.1 — hours come from shiftHours(), which resolves
        // override → the BLOCK's own time → the template
        // (shared/roster-month.js, REPORTS.2). This used to do its own
        // arithmetic straight off the TEMPLATE's times, so every manager-set
        // partial shift was billed at its template length and the assistant
        // answered a different number from /schedule's Reporting tab and from
        // the calendar — 229h against 257h for 1-16 Sep at Stillorgan. Same
        // fix ROSTER-FIX.5 made in src/lib/report-generator.js; the rows
        // fetchScheduledShiftRows returns already carry the overrides and the
        // block times, they were simply not being read.
        const staffHours = {}
        for (const s of (shifts || [])) {
          const name = s.profiles?.full_name || 'Unknown'
          if (!staffHours[name]) staffHours[name] = 0
          staffHours[name] += shiftHours(s)
        }
        const result = Object.entries(staffHours).map(([name, hours]) => ({ name, hours: Math.round(hours * 10) / 10 })).sort((a, b) => b.hours - a.hours)
        return { report: 'Staff Hours Worked', period: `${periodStart} to ${periodEnd}`, staff: result, total_hours: Math.round(result.reduce((s, r) => s + r.hours, 0) * 10) / 10 }
      }

      if (reportType === 'staff_cost') {
        // STAFFCOST.1 — pay rates and staff cost are owner/manager/master only
        // (src/lib/report-access.js). The tool itself stays open to head
        // coaches for staff_hours, so the gate is per type, here. `role` is the
        // caller's role at `locationId` (both come from the session).
        if (!RATE_REPORT_VIEWER_ROLES.includes(role)) {
          return { error: 'Permission denied: staff cost reports show pay rates, which only owners and managers can see. Please ask a manager or owner.' }
        }
        // Rate data only for staff linked to the active location (mirror
        // list_staff) — an unscoped profiles read would expose every
        // tenant's salary data (SAAS-1).
        const { data: links } = await db.from('profile_locations')
          .select('profile_id')
          .eq('location_id', locationId)
        const profileIds = [...new Set((links || []).map(l => l.profile_id))]
        let profiles = []
        if (profileIds.length > 0) {
          const { data } = await db.from('profiles')
            .select('id, full_name, employment_type, annual_salary, hourly_rate, contracted_hours_per_week')
            .in('id', profileIds)
            .eq('active', true)
          profiles = data || []
        }
        // RETIRE-SHIFTS-MIRROR.3 — reads shift_assignments+shift_blocks now.
        const { rows: shifts, error: shiftsError } = await fetchScheduledShiftRows(db, { locationId, periodStart, periodEnd })
        if (shiftsError) return { error: shiftsError }
        const rateMap = {}
        for (const p of profiles) {
          let rate = 0
          if (p.employment_type === 'contractor') rate = Number(p.hourly_rate) || 0
          else if (p.annual_salary && p.contracted_hours_per_week) rate = Number(p.annual_salary) / (Number(p.contracted_hours_per_week) * 52)
          rateMap[p.id] = { name: p.full_name, rate: Math.round(rate * 100) / 100 }
        }
        const costs = {}
        for (const s of (shifts || [])) {
          const p = rateMap[s.profile_id]
          if (!p) continue
          if (!costs[p.name]) costs[p.name] = { hours: 0, cost: 0, rate: p.rate }
          // AGENTROSTER.1 — effective hours, as above. Cost has to move with
          // hours or the two answers in the same reply disagree.
          const hrs = shiftHours(s)
          costs[p.name].hours += hrs
          costs[p.name].cost += hrs * p.rate
        }
        const result = Object.entries(costs).map(([name, d]) => ({ name, hours: Math.round(d.hours * 10) / 10, cost: `€${(Math.round(d.cost * 100) / 100).toFixed(2)}`, hourly_rate: `€${d.rate.toFixed(2)}` })).sort((a, b) => parseFloat(b.cost.slice(1)) - parseFloat(a.cost.slice(1)))
        const totalCost = Object.values(costs).reduce((s, d) => s + d.cost, 0)
        return { report: 'Staff Cost Breakdown', period: `${periodStart} to ${periodEnd}`, currency: 'EUR', staff: result, total_cost: `€${(Math.round(totalCost * 100) / 100).toFixed(2)}` }
      }

      return { error: `Use the Reporting tab for ${reportType} reports — navigate to /schedule and click Reporting` }
    }

    default:
      return { error: `Unknown tool: ${toolName}` }
  }
}

export async function POST(request) {
  // Server-side auth — the role and location used for permission checks
  // MUST come from the session, not from the request body. Trusting
  // client-supplied userContext.role would let any caller pretend to be
  // an owner.
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  // The `assistant` permission gates this route, mirroring the web AppShell
  // gate (hasPermission(user, 'assistant')). Web hides the bubble and mobile
  // hides the tile unless the user has it — enforce it server-side too so a
  // staff user (assistant defaults off) can't call the API directly.
  if (!hasPermission(user, 'assistant')) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) {
    return NextResponse.json({ success: false, error: 'ANTHROPIC_API_KEY not configured' }, { status: 500 })
  }

  // ASSISTCAP.1 — the org's OWN staff-assistant spend cap (mig 806), checked
  // HERE because both answer paths (the SSE stream below and the buffered
  // anthropicMessages call) are downstream of this point, so one gate covers
  // both and no future path can slip past by taking the other branch.
  //
  // Judged BEFORE any Anthropic call, so a capped org spends nothing more.
  // 402 Payment Required is the honest status: the request is well-formed and
  // the caller is authorised, there is simply no budget left. The message
  // names who can raise it, because the operator seeing this is usually not
  // the person who can (org admins and masters hold /settings/usage).
  //
  // getAssistantCapStatus fails open on any metering error — see its header:
  // a refusal caused by our own meter breaking is indistinguishable, to the
  // person typing, from the feature being broken.
  const assistantCap = await getAssistantCapStatus({ locationId: user.activeLocation?.id || null })
  if (assistantCap.capped) {
    return NextResponse.json({
      success: false,
      code: 'assistant_spend_cap',
      error: 'The assistant has reached this month\u2019s spend cap for your organisation. '
        + 'An owner or master can raise it in Settings \u2192 Usage, or it resets at the start of next month.',
      data: { capCents: assistantCap.capCents, spendCents: assistantCap.spendCents },
    }, { status: 402 })
  }

  const validation = await validateBody(request, ChatRequestSchema)
  if (!validation.ok) return validation.response
  const { messages, userContext: clientContext, stream: wantStream } = validation.data

  // Trusted context derived from the session. Display-only hints
  // (currentPage, permissions for UI) can still come from the client.
  const userContext = {
    name: user.full_name,
    role: user.role,
    userId: user.id,
    locationId: user.activeLocation?.id || null,
    locationName: user.activeLocation?.name || 'Unknown',
    // TZ.8b — the active studio's clock, for tools that judge "this year".
    timeZone: zoneOfLocation(user.activeLocation),
    // Client-supplied — sanitise before it lands in the system prompt below
    // (single line, length-capped) so a crafted value can't inject instructions.
    currentPage: String(clientContext?.currentPage || '/').split('\n')[0].slice(0, 120),
    permissions: user.permissions || {},
  }

  // Build the context-aware system prompt
  const contextBlock = `
## Current Session
- User: ${userContext.name} (${userContext.role})
- Current page: ${userContext.currentPage}
- Location: ${userContext.locationName}
- Location ID: ${userContext.locationId || 'none'}
- Permissions: ${JSON.stringify(userContext.permissions)}
- Today: ${todayStrIn(zoneOfLocation(user.activeLocation))}
`

  // Prompt caching (CACHE.1): the static SYSTEM_PROMPT (~3.1k tokens) and the
  // tool definitions (which render BEFORE system, so the breakpoint below
  // covers them too) are re-sent on every turn of the tool loop and on every
  // request. Mark the static block ephemeral so repeat turns/requests read it
  // from cache (~0.1× input cost) instead of reprocessing it; only the small
  // dynamic contextBlock after the breakpoint is billed at full rate. No
  // anthropic-beta header needed — caching is GA on anthropic-version
  // 2023-06-01. SYSTEM_PROMPT + tools clear the model's 1024-token minimum.
  const systemPrompt = [
    { type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: contextBlock },
  ]

  // Filter tools to only those the user's role permits — using the
  // server-trusted role, not the client-supplied one.
  // Local tools by the tier map; bridged tools by their own gate at the active
  // studio (ASSISTREG.2). Both are re-checked when the tool actually runs.
  const allowedTools = [
    ...TOOLS.filter(tool => checkToolPermission(tool.name, userContext.role)),
    ...allowedBridgedToolDefinitions(user),
  ]

  // STAFFASSISTPREFILL.1 (C108) — the list is client-sent. The API refuses a
  // request that opens on an assistant turn or ends on one (the "assistant
  // message prefill" 400), so normalise it before any call: open and end on a
  // user turn, alternate. A list ending on the assistant has nothing new to
  // answer; refuse it here rather than re-answer (and maybe re-run a write
  // tool for) the previous question.
  const turns = normaliseChatTurns(messages)
  if (turns.reason) {
    return NextResponse.json({
      success: false,
      code: turns.reason,
      error: 'Nothing to answer: the conversation must end on your message.',
    }, { status: 400 })
  }
  let claudeMessages = turns.messages

  const toolContext = {
    locationId: userContext.locationId,
    userId: userContext.userId,
    role: userContext.role,
    timeZone: userContext.timeZone,
    // ASSISTREG.2 — the bridge needs the session user: the registry gates read
    // rolesByLocation, and the studio is always user.activeLocation.
    user,
  }

  // ── Streaming path (ASSIST-STREAM.1) ────────────────────────────────
  // Opt-in via { stream: true }. Forwards Anthropic text deltas to the
  // client as SSE while still running the buffered tool-execution loop
  // between turns. The pure framing/accumulation logic is unit-tested in
  // assistant-stream.test.js; this function owns only the network + the
  // tool loop. The legacy buffered path below is untouched and is the
  // client's automatic fallback.
  if (wantStream) {
    const encoder = new TextEncoder()
    const sseStream = new ReadableStream({
      async start(controller) {
        const send = (obj) => controller.enqueue(encoder.encode(encodeClientEvent(obj)))
        let navigateTo = null
        try {
          let iterations = MAX_TOOL_ITERATIONS
          while (iterations-- > 0) {
            const res = await fetch(ANTHROPIC_API_URL, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
              },
              body: JSON.stringify({
                model: ASSISTANT_MODEL,
                max_tokens: 1024,
                system: systemPrompt,
                messages: claudeMessages,
                tools: allowedTools,
                stream: true,
              }),
            })
            if (!res.ok || !res.body) {
              const errText = await res.text().catch(() => 'stream_open_failed')
              send({ type: 'error', error: `Claude API error: ${errText}` })
              break
            }

            const reader = res.body.getReader()
            const decoder = new TextDecoder()
            const turn = initTurn()
            let buf = ''
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              buf += decoder.decode(value, { stream: true })
              const { events, rest } = splitSSEEvents(buf)
              buf = rest
              for (const evt of events) {
                const { textDelta } = applyAnthropicEvent(turn, evt)
                if (textDelta) send({ type: 'text', delta: textDelta })
              }
            }

            const { content, stopReason, usage } = finalizeTurn(turn)

            // SAAS4-M1 — meter the streamed turn (source: assistant_chat;
            // tracked but allowance-exempt). Fire-and-forget by design.
            if (usage) {
              recordUsage({
                locationId: userContext.locationId ?? null,
                source: 'assistant_chat',
                model: ASSISTANT_MODEL,
                usage,
              }).catch(() => {})
            }

            if (stopReason === 'tool_use') {
              claudeMessages.push({ role: 'assistant', content })
              const toolResults = []
              for (const block of content) {
                if (block.type === 'tool_use') {
                  const result = await executeTool(block.name, block.input, toolContext)
                  if (result && result.action === 'navigate') navigateTo = result.path
                  toolResults.push({
                    type: 'tool_result',
                    tool_use_id: block.id,
                    content: JSON.stringify(result),
                  })
                }
              }
              claudeMessages.push({ role: 'user', content: toolResults })
              send({ type: 'tool' }) // lets the client show a "working…" beat
              continue
            }

            // Final turn — text already streamed. Close out.
            send({ type: 'done', navigateTo })
            controller.close()
            return
          }
          // Ran out of iterations without a non-tool turn.
          send({ type: 'done', navigateTo })
          controller.close()
        } catch (err) {
          try { send({ type: 'error', error: err?.message || 'stream_error' }) } catch { /* controller already closed */ }
          try { controller.close() } catch { /* already closed */ }
        }
      },
    })

    return new Response(sseStream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  }

  // ── Buffered path (legacy / fallback) ───────────────────────────────
  // Loop to handle tool use (Claude may call multiple tools)
  let maxIterations = MAX_TOOL_ITERATIONS
  let finalResponse = null

  while (maxIterations > 0) {
    maxIterations--

    // SAAS4-M1 — metered via the shared wrapper (source: assistant_chat).
    const { res: claudeRes, data: claudeData } = await anthropicMessages(
      {
        model: ASSISTANT_MODEL,
        max_tokens: 1024,
        system: systemPrompt,
        messages: claudeMessages,
        tools: allowedTools,
      },
      { apiKey, locationId: userContext.locationId ?? null, source: 'assistant_chat' }
    )

    if (!claudeRes.ok) {
      const errText = await claudeRes.text()
      return NextResponse.json({ success: false, error: `Claude API error: ${errText}` }, { status: 500 })
    }

    // Check if Claude wants to use tools
    if (claudeData.stop_reason === 'tool_use') {
      // Add Claude's response to messages
      claudeMessages.push({ role: 'assistant', content: claudeData.content })

      // Execute each tool call. Context is the trusted server-derived
      // userContext built from the session — never the raw client input.
      const toolResults = []
      for (const block of claudeData.content) {
        if (block.type === 'tool_use') {
          const result = await executeTool(block.name, block.input, {
            locationId: userContext.locationId,
            userId: userContext.userId,
            role: userContext.role,
            timeZone: userContext.timeZone,
            // ASSISTREG.2 — the bridge needs the session user: the registry
            // gates read rolesByLocation, and the studio is activeLocation.
            user,
          })
          toolResults.push({
            type: 'tool_result',
            tool_use_id: block.id,
            content: JSON.stringify(result),
          })
        }
      }

      // Add tool results and continue the loop
      claudeMessages.push({ role: 'user', content: toolResults })
    } else {
      // Claude is done — extract text response
      finalResponse = claudeData
      break
    }
  }

  if (!finalResponse) {
    return NextResponse.json({ success: false, error: 'Assistant exceeded maximum tool iterations' }, { status: 500 })
  }

  // Extract text and any navigation actions from the response
  const textBlocks = finalResponse.content.filter(b => b.type === 'text')
  const text = textBlocks.map(b => b.text).join('\n')

  // Check if any tool results had navigation actions
  let navigateTo = null
  for (const msg of claudeMessages) {
    if (msg.role === 'user' && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block.type === 'tool_result') {
          try {
            const result = JSON.parse(block.content)
            if (result.action === 'navigate') {
              navigateTo = result.path
            }
          } catch {}
        }
      }
    }
  }

  return NextResponse.json({
    response: text,
    navigateTo,
  })
}
