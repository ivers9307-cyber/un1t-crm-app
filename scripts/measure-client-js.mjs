#!/usr/bin/env node
// PERF.5 — how much client JavaScript each route loads, from the build manifests.
//
// Run `npm run build` first, then:
//   npm run measure:client-js -- /terms '/event/[slug]'
// A route is its folder under .next/server/app. With no arguments every route is
// printed, largest first. One line per route:
//   <raw KB>\t<gzip KB>\t<file count>\t<route>
//
// The size is every file the route's client-reference manifest lists in
// entryJSFiles (layouts included, each file counted once).
//
// It is NOT everything a browser downloads. The root runtime and polyfill files
// are left out, and so is every chunk behind next/dynamic, so a route that
// renders a lazily loaded component downloads more than the figure. A drop that
// comes from moving code behind next/dynamic is therefore no saving for a page
// that renders it: there the new figure is only a floor.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import zlib from 'node:zlib'

const BUILD_DIR = '.next'
const APP_DIR = path.join(BUILD_DIR, 'server', 'app')
const MANIFEST = 'page_client-reference-manifest.js'

if (!fs.existsSync(APP_DIR)) {
  console.error(`${APP_DIR} not found. Run "npm run build" first.`)
  process.exit(1)
}

/** route -> manifest file, for every page that has one. */
const manifests = new Map(
  fs
    .readdirSync(APP_DIR, { recursive: true })
    .filter((file) => path.basename(file) === MANIFEST)
    .map((file) => [path.posix.join('/', path.dirname(file).split(path.sep).join('/')), path.join(APP_DIR, file)]),
)

const sizes = new Map()

function sizeOf(file) {
  if (!sizes.has(file)) {
    const content = fs.readFileSync(path.join(BUILD_DIR, file))
    sizes.set(file, { raw: content.length, gzip: zlib.gzipSync(content).length })
  }
  return sizes.get(file)
}

function measure(route) {
  // The manifest is a script that assigns to globalThis.__RSC_MANIFEST[<page>].
  // Run it in its own context, whose global object is the stub.
  const stub = {}
  vm.runInNewContext(fs.readFileSync(manifests.get(route), 'utf8'), stub)
  const [manifest] = Object.values(stub.__RSC_MANIFEST)
  const files = new Set(Object.values(manifest.entryJSFiles).flat())
  let raw = 0
  let gzip = 0
  for (const file of files) {
    const size = sizeOf(file)
    raw += size.raw
    gzip += size.gzip
  }
  return { raw, gzip, count: files.size, route }
}

const named = process.argv.slice(2)
const missing = named.filter((route) => !manifests.has(route))
for (const route of missing) console.error(`No client manifest for route ${route}`)

const rows = (named.length ? named.filter((route) => manifests.has(route)) : [...manifests.keys()]).map(measure)
if (!named.length) rows.sort((a, b) => b.raw - a.raw)

const kb = (bytes) => Math.round(bytes / 1024)
// One write, so piping into `head` does not end in EPIPE.
process.stdout.write(rows.map((row) => `${kb(row.raw)}\t${kb(row.gzip)}\t${row.count}\t${row.route}\n`).join(''))

if (missing.length) process.exitCode = 1
