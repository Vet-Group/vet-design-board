// The libraries this app shares with the Workspace shell (React, the router, the tools) must be the exact versions of
// the erp checkout's frontend/package.json: the screens are compiled into the shell's build, and the tests run on the
// shell's install (ADR-14). A drift fails here, and the fix is to change this app's package.json.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { erpFrontend } from './erp-dir.js'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const mine = read(fileURLToPath(new URL('../package.json', import.meta.url)))
const erp = read(resolve(erpFrontend(), 'package.json'))
const theirs = { ...erp.devDependencies, ...erp.dependencies }
const EXACT = /^\d+\.\d+\.\d+$/

const problems = []
for (const section of ['dependencies', 'devDependencies']) {
  for (const [name, version] of Object.entries(mine[section] ?? {})) {
    if (!EXACT.test(version)) problems.push(`${name} ${version}: not an exact version`)
    else if (!(name in theirs)) problems.push(`${name}: not in erp's package.json, so the shell's build cannot resolve it`)
    else if (theirs[name] !== version) problems.push(`${name}: ${version} here, ${theirs[name]} in erp`)
  }
}
// What the shell's build resolves for the screens, which they must therefore declare for their own tests and types.
for (const name of ['react', 'react-dom', 'react-router-dom', 'nuqs', 'swr', 'frappe-react-sdk']) {
  if (!mine.devDependencies?.[name]) problems.push(`${name}: a shared library missing from devDependencies`)
}
if (problems.length) {
  console.error(`The versions differ from the erp checkout:\n${problems.map((line) => `  ${line}`).join('\n')}`)
  process.exit(1)
}
console.log('versions match the erp checkout')
