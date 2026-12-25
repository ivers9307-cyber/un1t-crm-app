'use client'

// EMBEDFORM.1 — the code to paste into a website or Linktree for each studio's
// sign-up form (/embed/lead/<studio page slug>). Shown on Settings → Landing
// pages. Copy only: nothing here writes.

import { useState } from 'react'
import { Button } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'

export function embedSnippet(baseUrl, slug) {
  return `<iframe src="${baseUrl}/embed/lead/${slug}" title="Sign up" style="width:100%;max-width:480px;height:520px;border:0" loading="lazy"></iframe>`
}

function Row({ name, snippet, url }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try { await navigator.clipboard.writeText(snippet); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* clipboard blocked */ }
  }
  return (
    <div className="py-4">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-semibold text-un1t-text">{name}</p>
        <div className="flex items-center shrink-0 gap-3 text-sm">
          <a href={url} target="_blank" rel="noopener noreferrer" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center md:min-h-0`}>Preview</a>
          <Button size="sm" variant="secondary" className="max-md:h-11" onClick={copy}>
            {copied ? 'Copied' : 'Copy code'}
          </Button>
        </div>
      </div>
      <pre className="mt-2 overflow-x-auto rounded-lg bg-un1t-surface p-3 text-sm text-un1t-subtle whitespace-pre-wrap break-all">{snippet}</pre>
    </div>
  )
}

export default function EmbedFormSnippets({ forms }) {
  if (!forms?.length) return null
  return (
    <section className="mt-10 max-w-3xl">
      <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Website sign-up form</h2>
      <p className="mb-3 mt-1 text-sm text-un1t-subtle">
        Paste this code into your website, Linktree or any page builder that accepts an embed. People who sign up
        join the studio&apos;s list and pipeline like the landing page form, with the marketing box ticked by default.
      </p>
      <div className="divide-y divide-un1t-border border-y border-un1t-border">
        {forms.map((f) => <Row key={f.slug} name={f.name} snippet={embedSnippet(f.baseUrl, f.slug)} url={`${f.baseUrl}/embed/lead/${f.slug}`} />)}
      </div>
    </section>
  )
}
