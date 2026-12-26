import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  advisoryId,
  collectAdvisories,
  validateAllowlist,
  classifyAdvisories,
} from '../scripts/audit-allowlist.mjs'

// Captured verbatim from `npm audit --omit=dev --audit-level=high --json`
// against the pre-fix lockfile (ip-address 10.2.0, reached via
// imapflow → socks). This is the exact payload that had the Dependency
// audit workflow red from 2026-08-04 to 2026-08-07, and it is the reason
// the severity split below matters: npm reports the PACKAGE as high
// while only ONE of its three `via` advisories is high.
const IP_ADDRESS_REPORT = {
  auditReportVersion: 2,
  vulnerabilities: {
    'ip-address': {
      name: 'ip-address',
      severity: 'high',
      isDirect: false,
      via: [
        {
          source: 1130722,
          name: 'ip-address',
          dependency: 'ip-address',
          title:
            'ip-address: Address4 decodes leading-zero octets as decimal while resolvers decode them as octal, allowing SSRF and trust-boundary bypass',
          url: 'https://github.com/advisories/GHSA-mwp4-54f8-5fhr',
          severity: 'high',
          range: '<=10.3.0',
        },
        {
          source: 1130723,
          name: 'ip-address',
          dependency: 'ip-address',
          title:
            'ip-address: a CIDR suffix on the parsed address suppresses special-use classification and can bypass SSRF and trust-boundary checks',
          url: 'https://github.com/advisories/GHSA-4xrf-jv44-h6hh',
          severity: 'moderate',
          range: '>=10.1.1 <=10.2.1',
        },
        {
          source: 1130724,
          name: 'ip-address',
          dependency: 'ip-address',
          title:
            'ip-address: misclassification of IPv4-mapped/NAT64 IPv6 addresses can bypass SSRF and trust-boundary checks',
          url: 'https://github.com/advisories/GHSA-22jq-vg5j-6vgg',
          severity: 'moderate',
          range: '>=10.1.1 <=10.2.0',
        },
      ],
      effects: [],
      range: '<=10.3.0',
    },
  },
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 1, critical: 0, total: 1 } },
}

const CLEAN_REPORT = {
  auditReportVersion: 2,
  vulnerabilities: {},
  metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
}

describe('advisoryId', () => {
  it('prefers the GHSA id from the advisory url', () => {
    expect(advisoryId({ url: 'https://github.com/advisories/GHSA-mwp4-54f8-5fhr', source: 1130722 })).toBe(
      'GHSA-mwp4-54f8-5fhr'
    )
  })

  it('falls back to the npm source id when there is no GHSA url', () => {
    expect(advisoryId({ source: 99 })).toBe('npm-99')
  })
})

describe('collectAdvisories', () => {
  it('gates only the high/critical via entries, not the whole package', () => {
    const { gated, informational } = collectAdvisories(IP_ADDRESS_REPORT)
    expect(gated.map((a) => a.id)).toEqual(['GHSA-mwp4-54f8-5fhr'])
    // The two moderates ride along on a package npm labels `high`. If
    // they were gated too, accepting the real high would still leave the
    // build red for advisories below the threshold.
    expect(informational.map((a) => a.id)).toEqual(['GHSA-4xrf-jv44-h6hh', 'GHSA-22jq-vg5j-6vgg'])
  })

  it('carries the package, range and url through for the failure message', () => {
    const { gated } = collectAdvisories(IP_ADDRESS_REPORT)
    expect(gated[0]).toMatchObject({
      package: 'ip-address',
      range: '<=10.3.0',
      url: 'https://github.com/advisories/GHSA-mwp4-54f8-5fhr',
    })
  })

  it('returns nothing for a clean report', () => {
    expect(collectAdvisories(CLEAN_REPORT)).toEqual({ gated: [], informational: [] })
  })

  it('ignores string `via` entries (transitive pointers, not advisories)', () => {
    const report = {
      vulnerabilities: {
        socks: { name: 'socks', severity: 'high', via: ['ip-address'] },
      },
    }
    expect(collectAdvisories(report).gated).toEqual([])
  })

  it('de-dupes an advisory reported under several dependents', () => {
    const via = {
      source: 1,
      name: 'ip-address',
      title: 'x',
      url: 'https://github.com/advisories/GHSA-mwp4-54f8-5fhr',
      severity: 'high',
    }
    const report = {
      vulnerabilities: {
        'ip-address': { name: 'ip-address', via: [via] },
        socks: { name: 'socks', via: [via] },
      },
    }
    expect(collectAdvisories(report).gated).toHaveLength(1)
  })

  it('survives a malformed report without throwing', () => {
    expect(collectAdvisories(null)).toEqual({ gated: [], informational: [] })
    expect(collectAdvisories({})).toEqual({ gated: [], informational: [] })
  })
})

describe('validateAllowlist', () => {
  const valid = { id: 'GHSA-mwp4-54f8-5fhr', package: 'ip-address', reason: 'because', expires: '2026-12-01' }

  it('accepts a well-formed entry', () => {
    expect(validateAllowlist([valid])).toEqual([])
  })

  it('rejects an entry with no expiry — that would be a permanent mute', () => {
    const { expires: _expires, ...noExpiry } = valid
    expect(validateAllowlist([noExpiry]).join()).toMatch(/missing "expires"/)
  })

  it.each(['reason', 'package', 'id'])('rejects an entry missing %s', (field) => {
    const entry = { ...valid }
    delete entry[field]
    expect(validateAllowlist([entry]).join()).toMatch(new RegExp(`missing "${field}"`))
  })

  it('rejects a non ISO expiry', () => {
    expect(validateAllowlist([{ ...valid, expires: '1 Dec 2026' }]).join()).toMatch(/want YYYY-MM-DD/)
  })

  it('treats an empty allowlist as valid', () => {
    expect(validateAllowlist([])).toEqual([])
    expect(validateAllowlist(undefined)).toEqual([])
  })
})

describe('classifyAdvisories', () => {
  const { gated } = collectAdvisories(IP_ADDRESS_REPORT)
  const entry = {
    id: 'GHSA-mwp4-54f8-5fhr',
    package: 'ip-address',
    reason: 'imapflow never configures a SOCKS proxy',
    expires: '2026-12-01',
  }

  it('fails an advisory that is not on the allowlist — the new-advisory signal', () => {
    const { unlisted, accepted, expired } = classifyAdvisories(gated, [], '2026-08-07')
    expect(unlisted.map((a) => a.id)).toEqual(['GHSA-mwp4-54f8-5fhr'])
    expect(accepted).toEqual([])
    expect(expired).toEqual([])
  })

  it('accepts an unexpired allowlisted advisory', () => {
    const { accepted, unlisted, expired } = classifyAdvisories(gated, [entry], '2026-08-07')
    expect(accepted.map((a) => a.id)).toEqual(['GHSA-mwp4-54f8-5fhr'])
    expect(accepted[0].entry.reason).toBe(entry.reason)
    expect(unlisted).toEqual([])
    expect(expired).toEqual([])
  })

  it('fails once the entry expires — entries cannot rot into a permanent mute', () => {
    const { expired, accepted } = classifyAdvisories(gated, [entry], '2026-12-02')
    expect(expired.map((a) => a.id)).toEqual(['GHSA-mwp4-54f8-5fhr'])
    expect(accepted).toEqual([])
  })

  it('still accepts on the expiry date itself (expiry is exclusive)', () => {
    const { accepted, expired } = classifyAdvisories(gated, [entry], '2026-12-01')
    expect(accepted).toHaveLength(1)
    expect(expired).toEqual([])
  })

  it('matches the GHSA id case-insensitively', () => {
    const { accepted } = classifyAdvisories(gated, [{ ...entry, id: 'ghsa-MWP4-54f8-5FHR' }], '2026-08-07')
    expect(accepted).toHaveLength(1)
  })

  it('reports an entry for a no-longer-present advisory as stale, without failing', () => {
    const { stale, unlisted, expired } = classifyAdvisories([], [entry], '2026-08-07')
    expect(stale.map((e) => e.id)).toEqual([entry.id])
    expect(unlisted).toEqual([])
    expect(expired).toEqual([])
  })

  it('is clean for the post-fix report — the state this PR ships', () => {
    const post = collectAdvisories(CLEAN_REPORT)
    const { unlisted, expired, accepted, stale } = classifyAdvisories(post.gated, [], '2026-08-07')
    expect([unlisted, expired, accepted, stale].every((a) => a.length === 0)).toBe(true)
  })
})

// DEPAUDIT.2 — the allowlist files that actually ship.
//
// check-dependency-audit.mjs validates whatever allowlist it is handed at
// runtime, so a malformed one fails the CI job rather than the test suite —
// and only on a dep-touching PR, since that is the workflow's `paths:`
// trigger. These read the real files off disk so a typo (missing expiry, bad
// date, id/package mix-up) fails locally on `npm test` instead.
//
// The mobile file arrived with DEPAUDIT.2, which turned on the mobile tree's
// audit for the first time. It shipped EMPTY (the linkify-it pair it briefly
// carried was fixed by the override instead — see the comment on the
// empty-state test below, and CHANGELOG 478/479). As of DEPAUDIT.3 /
// CHANGELOG 533 it carries exactly the two image-size accepts, the one case
// where no patched version exists at any version.
describe('the shipped allowlist files', () => {
  const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'))

  for (const [label, path] of [
    ['web', '../.audit-allowlist.json'],
    ['mobile', '../mobile/.audit-allowlist.json'],
  ]) {
    it(`${label}: is valid JSON with a well-formed accepted[]`, () => {
      const file = load(path)
      expect(Array.isArray(file.accepted)).toBe(true)
      expect(validateAllowlist(file.accepted)).toEqual([])
    })

    it(`${label}: every entry has a real reason and an unexpired date`, () => {
      for (const entry of load(path).accepted) {
        // A generic "low risk" is explicitly not a reason — the readme asks
        // for the code path, so require something substantive.
        expect(entry.reason.length, `${entry.id} reason too thin`).toBeGreaterThan(60)
        // An entry shipped already-expired would fail CI the moment it lands.
        expect(
          new Date(entry.expires).getTime(),
          `${entry.id} expires in the past`,
        ).toBeGreaterThan(new Date('2026-08-07').getTime())
      }
    })
  }

  // The web tree accepts NOTHING. Empty is the healthy state, and it is worth
  // asserting rather than assuming: an accept that creeps in without a
  // reviewer noticing is exactly how a gate stops being a gate.
  //
  // Mobile briefly carried the two linkify-it advisories
  // (GHSA-22p9-wv53-3rq4, GHSA-v245-v573-v5vm) on the belief that no fix
  // existed — npm reports fixAvailable:false for them. That reading was
  // wrong: fixAvailable:false means "no fix reachable within the CURRENT
  // constraints", not "no patched version published". linkify-it 5.0.2 is
  // patched, and an `overrides` entry in mobile/package.json changes the
  // constraint. They are fixed, not accepted. See CHANGELOG 478.
  it.each([['web', '../.audit-allowlist.json']])(
    '%s accepts nothing — empty is the healthy state',
    (_label, path) => {
      expect(load(path).accepted).toEqual([])
    },
  )

  // Mobile accepts EXACTLY the two image-size advisories — and nothing else.
  // This is materially different from the linkify-it lesson above, and the
  // distinction was verified against the REGISTRY, not npm's report:
  // linkify-it's fixAvailable:false was a constraint artefact (5.0.2 existed;
  // an override changed the constraint and fixed it). For image-size, the
  // GitHub Advisory API shows first_patched_version: none for BOTH ids, and
  // the npm registry's latest published image-size IS the vulnerable 2.0.2 —
  // no version exists to override to. metro also pins ^1.0.2, and 2.x would
  // break its string-path call in metro/src/Assets.js (2.x's sync API is
  // Uint8Array-only) even if a patched 2.x existed. See CHANGELOG 533.
  //
  //
  // DEPAUDIT.5 (2026-09-30) added the two brace-expansion advisories, and
  // they are a DIFFERENT kind of accept: a patched 2.1.7 exists and
  // minimatch@9's `^2.0.2` admits it, so a mobile lockfile bump would fix
  // them. They are accepted only because mobile/package-lock.json is an OTA
  // publish path and the vulnerable copy sits under a build-time Expo config
  // plugin (@bacons/apple-targets) whose glob patterns are all hard-coded.
  // Take the lockfile bump with the next native release and drop them here.
  //
  // DEPAUDIT.6 (2026-10-03) added braces (GHSA-vfj7-8cjw-p6xm) and
  // node-forge (GHSA-86w9-cpqp-85rv). Like image-size, NEITHER has a patched
  // release (braces <= 3.0.3 and node-forge <= 1.4.0 are every published
  // version). Both were checked against a source-mapped `expo export`: the
  // shipped bundle contains neither, nor any module that imports them
  // (micromatch/fast-glob/chokidar/tailwindcss, @expo/code-signing-certificates).
  // DEPAUDIT.7 (2026-10-25) dropped the braces accept: the gate reported it
  // stale (braces no longer high/critical).
  //
  // DEPAUDIT.7 added zod (GHSA-mrhx-c7xc-m3w5) for the copy nested under
  // expo > @expo/cli only, which pins zod ^3 (no patched 3.x exists) and uses
  // it for `expo start`'s dev-tools schemas; a source-mapped `expo export`
  // holds no module from that copy (the app's own zod is 4.6.7, patched).
  //
  // DEPAUDIT.8 (2026-11-01, on #2275 MCP.1, which touches nothing under
  // mobile/) added FIVE more node-forge ids on the same single build-time
  // copy (TLS record DoS x2, PEM ReDoS, PKCS#12 MAC forgery, X.509
  // basicConstraints bypass). Unlike DEPAUDIT.6, a patched 1.4.2 NOW exists
  // and both parents (@expo/cli, @expo/code-signing-certificates) declare
  // ^1.3.3, so `npm update node-forge --package-lock-only` fixes all six —
  // they stay accepted for the brace-expansion reason (the mobile lockfile
  // is an OTA publish path): take the bump with the next native release and
  // drop every node-forge id here. DEPAUDIT.8 also added decode-uri-component
  // (GHSA-qr28-fpjm-wq7f), the one RUNTIME-reachable accept: expo-router@57 >
  // query-string@7.1.3 (pins ^0.2.2) parses the query string of a deep link
  // the phone opens. Its patched 0.5.1 is ESM-only (type: module, default
  // export) and query-string 7 does `require('decode-uri-component')()`, so
  // an override would crash the router at launch (the linkify-it 6.x class
  // below); npm's fix is expo-router 58, an Expo SDK bump. Drop it with SDK 58.
  //
  // DEPAUDIT.9 (2026-11-11, on a PR touching nothing but this allowlist and a
  // changelog entry) added TWO more node-forge ids, published overnight, on
  // that same single build-time 1.4.0 copy with the same two ^1.3.3 parents:
  // a PKCS#1 v1.5 signature-VERIFY forgery via a non-canonical DigestInfo
  // encoding (the GHSA-86w9-cpqp-85rv class) and a resource exhaustion in
  // asn1.fromDer on a crafted BIT STRING, reachable only through
  // forge.pki.certificateFromPem, whose one call site parses the stdout of
  // the macOS `security` binary. Same accept reason as the DEPAUDIT.8 six.
  // Correction to the note above: the patched release is 1.4.3, not 1.4.2 —
  // `^1.3.3` already admits it, so `npm update node-forge --package-lock-only`
  // closes ALL EIGHT node-forge ids at once. It edits mobile/package-lock.json,
  // which is an OTA publish path, and the fleet is frozen on 2.3.x while 2.4.0
  // sits in App Review. Both expire 2026-12-15: take the bump with the next
  // native release and drop every node-forge id here.
  //
  // DEPAUDIT.10 (2026-12-12) took that bump and dropped all ten fixable
  // accepts (two brace-expansion, eight node-forge), three days before they
  // expired: `npm update cross-spawn node-forge ws brace-expansion
  // --package-lock-only` in mobile/, which also closed five advisories
  // published since and never accepted (cross-spawn x3, one more node-forge,
  // ws). It did not need the native release the notes above waited for:
  // `expo export` for iOS and for Android, run from the lockfile before and
  // after the bump, gives byte-identical output, because the bundle holds no
  // module from any of the four packages.
  // The OTA the merge publishes carries the code phones already run. What is
  // left is what cannot be fixed by a bump: image-size (no patched release),
  // zod under @expo/cli (pins ^3) and decode-uri-component (needs SDK 58).
  //
  // DEPAUDIT.12 (2026-12-25) dropped plist (its advisory was narrowed to 5.0.0,
  // and the tree has 3.1.1) and added the two domutils ids: the fix is 4.1.0, no
  // 3.x is patched, and react-native-svg > css-select 5 needs ^3.0.1. A
  // source-mapped `expo export` holds no module of domutils or css-select.
  //
  // Exact-match on sorted ids, so ANY additional accept — or a swap to a
  // different id — still fails here and forces a reviewed decision.
  it('mobile accepts exactly the image-size, dev-server zod, expo-router decode-uri-component and unbundled domutils advisories', () => {
    const ids = load('../mobile/.audit-allowlist.json')
      .accepted.map((e) => e.id)
      .sort()
    expect(ids).toEqual([
      'GHSA-42h4-gpjh-8xhf', // domutils under react-native-svg > css-select (DEPAUDIT.12)
      'GHSA-5p2g-fcmc-qvqq', // image-size
      'GHSA-67qx-9g9r-35qr', // domutils, the same copy (DEPAUDIT.12)
      'GHSA-mrhx-c7xc-m3w5', // zod under @expo/cli (DEPAUDIT.7)
      'GHSA-qr28-fpjm-wq7f', // decode-uri-component under expo-router@57 (DEPAUDIT.8)
      'GHSA-w3rx-r6r6-pgpr', // image-size
    ])
  })

})

// The override is the whole reason mobile's allowlist is empty, and it lives in
// a file nobody reads during a feature change. The audit gate would catch its
// removal, but only on a dep-touching PR (that is the workflow's `paths:`
// trigger) — so assert it here too, where `npm test` sees it on every change.
describe('mobile linkify-it override', () => {
  const pkg = JSON.parse(
    readFileSync(new URL('../mobile/package.json', import.meta.url), 'utf8'),
  )

  it('pins linkify-it above the vulnerable <=5.0.1 range', () => {
    expect(pkg.overrides?.['linkify-it']).toBe('^5.0.2')
  })

  it('does NOT reach for 6.x, which would break markdown-it at runtime', () => {
    // linkify-it 6 switched to named exports (`exports.LinkifyIt = …`).
    // markdown-it (10 before DEPAUDIT.7, 14 since) consumes the DEFAULT export
    // (`require('linkify-it')` / `import LinkifyIt from 'linkify-it'`) and
    // calls `new LinkifyIt()`, so 6.x throws "LinkifyIt is not a constructor"
    // when MarkdownIt is constructed — the contracts screen white-screens on mount.
    // 5.0.2 still does `module.exports = LinkifyIt`, which is why it is safe.
    expect(pkg.overrides['linkify-it']).not.toMatch(/\^?6\./)
  })

  it('resolves to a single pinned version in the lockfile', () => {
    const lock = JSON.parse(
      readFileSync(new URL('../mobile/package-lock.json', import.meta.url), 'utf8'),
    )
    const versions = Object.entries(lock.packages || {})
      .filter(([path]) => path.endsWith('node_modules/linkify-it'))
      .map(([, v]) => v.version)
    expect(versions.length).toBeGreaterThan(0)
    for (const v of versions) {
      expect(v, 'a linkify-it in the vulnerable range survived the override').not.toMatch(
        /^([0-4]\.|5\.0\.[01]$)/,
      )
    }
  })
})

// DEPAUDIT.7: react-native-markdown-display@7.0.2 (its latest) pins markdown-it
// ^10.0.0 and builds `MarkdownIt({ typographer: true })`, which runs the
// smartquotes rule GHSA-r7fv-28h4-cvq7 makes quadratic (fixed in 14.3.2). The
// override is the fix; assert it here for the same reason as linkify-it's.
describe('mobile markdown-it override', () => {
  const pkg = JSON.parse(
    readFileSync(new URL('../mobile/package.json', import.meta.url), 'utf8'),
  )

  it('pins markdown-it to the patched 14.x line', () => {
    // Not 15.x: react-native-markdown-display was checked against 14 only
    // (same AST for a contract-shaped fixture, and Metro bundles index.mjs).
    expect(pkg.overrides?.['markdown-it']).toBe('^14.3.2')
  })

  it('leaves no vulnerable markdown-it in the lockfile', () => {
    const lock = JSON.parse(
      readFileSync(new URL('../mobile/package-lock.json', import.meta.url), 'utf8'),
    )
    const versions = Object.entries(lock.packages || {})
      .filter(([path]) => path.endsWith('node_modules/markdown-it'))
      .map(([, v]) => v.version)
    expect(versions.length).toBeGreaterThan(0)
    for (const v of versions) {
      const [major, minor, patch] = v.split('.').map(Number)
      const patched = major === 14 && (minor > 3 || (minor === 3 && patch >= 2))
      expect(patched, `markdown-it ${v} is in the vulnerable range`).toBe(true)
    }
  })
})
