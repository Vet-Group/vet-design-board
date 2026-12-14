import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// erp runs the board in a persona e2e (frontend/e2e/design-board.spec.ts) that finds elements by the texts and labels of
// the screens, and its partner access test lists the methods a design partner may call. Neither runs in this repo, so
// a board release that changes one of them only broke erp's pin PR. These tests read erp's main (VET_ERP_E2E_DIR, else
// the VET_ERP_DIR checkout) as text and fail here instead.
//
// A board change that has to differ from erp's main (it is fixed in the pin PR, which carries the e2e change too) is
// listed in PENDING_PIN until that pin PR is merged: a text of the spec, or a method of the partner list.
const PENDING_PIN: string[] = []

const erp = process.env.VET_ERP_E2E_DIR ?? process.env.VET_ERP_DIR
if (!erp) throw new Error('VET_ERP_E2E_DIR or VET_ERP_DIR is not set: it is the root of an erp checkout (see README.md)')
const SPEC = 'frontend/e2e/design-board.spec.ts'
const ALLOWED_FILE = 'vet_erp/vet_governance/tests/test_partner_access.py'
const CONTRACT_FILE = resolve(fileURLToPath(import.meta.url), '../../../vet_design_board/vet_contract.py')
const read = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')

// The Python files are read as text: a Python comment line is dropped, a string of either file is what is left.
const code = (text: string) => text.replace(/^\s*#.*$/gm, '')
const strings = (text: string) => [...text.matchAll(/"([^"\n]+)"/g)].map((m) => m[1] as string)

// A literal passed to a call of the spec. A template literal counts up to its first `${`; a regular expression is
// not a literal here and is left out.
const QUOTED = String.raw`(['"` + '`' + String.raw`])((?:\\.|(?!\1)[^\\])*)\1`
const CALLS: [string, RegExp][] = [
  ['getByRole name', new RegExp(String.raw`\bgetByRole\(\s*['"][^'"]+['"]\s*,\s*\{[^}]*?\bname:\s*` + QUOTED, 'g')],
  ['text', new RegExp(String.raw`\b(?:getByText|toContainText|getByLabel|getByPlaceholder)\(\s*` + QUOTED, 'g')],
]

function specLiterals(spec: string): { kind: string; text: string }[] {
  const found = new Map<string, string>()
  for (const [kind, re] of CALLS) {
    for (const m of spec.matchAll(re)) {
      const text = (m[2] as string).replace(/\$\{.*$/s, '').replace(/\\(.)/g, '$1')
      if (text.trim()) found.set(text, kind)
    }
  }
  return [...found].map(([text, kind]) => ({ kind, text }))
}

// shortcut: the board source is searched as one text, so a literal that occurs anywhere in it counts, and a literal
// of several words also counts without its last word, which a template of the board may fill (`Created task MUG-`
// in the spec, `Created task ${sku}` in the source); tighten it when a drift slips through.
function sourceText(): string {
  const root = resolve(fileURLToPath(import.meta.url), '..')
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => read(resolve(root, name)))
    .join('\n')
}

describe('the texts that the persona e2e of erp looks for', () => {
  const spec = read(resolve(erp, SPEC))
  const literals = specLiterals(spec)
  const source = sourceText()

  it('are found in the spec', () => {
    expect(literals.length, `no texts were found in ${SPEC}: has the spec changed its form?`).toBeGreaterThan(10)
  })

  it.each(literals.map((l) => [l.text, l] as const))('%s is still shown by the board', (_text, { kind, text }) => {
    if (PENDING_PIN.includes(text)) return
    const words = text.trimEnd().split(/\s+/)
    const withoutLast = words.length > 1 ? text.slice(0, text.trimEnd().lastIndexOf(words.at(-1) as string)) : text
    expect(
      source.includes(text) || source.includes(withoutLast),
      `erp's e2e (${SPEC}) looks for the ${kind} "${text}", which no source of the board shows any more. ` +
        `Update erp's e2e in the pin PR of this release, and list "${text}" in PENDING_PIN of this test until that PR is merged.`,
    ).toBe(true)
  })
})

describe('the methods of a design partner that erp lists', () => {
  const board = (() => {
    const text = code(read(CONTRACT_FILE))
    const prefixes = new Map([...text.matchAll(/^(_\w+) = "([^"]+)"/gm)].map((m) => [m[1], m[2]]))
    const block = /^_PARTNER = frozenset\(\n([\s\S]*?)\n\)$/m.exec(text)?.[1]
    if (!block) throw new Error('the _PARTNER set of vet_contract.py has changed its form: update this test')
    const groups = [...block.matchAll(/\*\(\s*(_\w+) \+ name\s+for name in \(([^)]*)\)\s*\)/g)]
    const grouped = groups.flatMap((g) => strings(g[2] as string).map((name) => `${prefixes.get(g[1] as string)}${name}`))
    return new Set([...grouped, ...strings(groups.reduce((rest, g) => rest.replace(g[0], ''), block))])
  })()
  const erpAllowed = (() => {
    const block = /^ALLOWED = frozenset\(\s*\{([\s\S]*?)\}\s*\)/m.exec(code(read(resolve(erp, ALLOWED_FILE))))?.[1]
    if (!block) throw new Error(`ALLOWED of ${ALLOWED_FILE} has changed its form: update this test`)
    return new Set(strings(block).filter((method) => method.startsWith('vet_design_board.')))
  })()
  const own = [...board].filter((method) => method.startsWith('vet_design_board.'))

  it('are found in both files', () => {
    expect(own.length, 'no vet_design_board method was read from vet_contract.py').toBeGreaterThan(10)
    expect(erpAllowed.size, `no vet_design_board method was read from ALLOWED of ${ALLOWED_FILE}`).toBeGreaterThan(10)
  })

  it('are the same in vet_contract.py and in ALLOWED of erp', () => {
    const missingInErp = own.filter((m) => !erpAllowed.has(m) && !PENDING_PIN.includes(m)).sort()
    const missingHere = [...erpAllowed].filter((m) => !board.has(m) && !PENDING_PIN.includes(m)).sort()
    expect(
      { missingInErp, missingHere },
      `The partner methods of vet_contract.py and ALLOWED of erp (${ALLOWED_FILE}) differ. ` +
        `Not in ALLOWED of erp: ${missingInErp.join(', ') || 'none'}. Not in vet_contract.py: ${missingHere.join(', ') || 'none'}. ` +
        `Update ALLOWED in the pin PR of this release, and list the method in PENDING_PIN of this test until that PR is merged.`,
    ).toEqual({ missingInErp: [], missingHere: [] })
  })
})
