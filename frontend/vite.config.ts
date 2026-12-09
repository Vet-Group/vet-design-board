import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { erpFrontend } from './scripts/erp-dir.js'

// This app has no bundle of its own: the Workspace shell compiles the screens into its build (ADR-14). Vite only runs
// the tests, on the install and the shared package of the erp checkout (VET_ERP_DIR), so there is one React.
const erp = erpFrontend().replaceAll('\\', '/')
const ui = `${erp}/packages/ui/src`

// The libraries the shell shares with its spaces. `dedupe` alone leaves a second copy for the test files, and the
// testing libraries `require` react-dom from their own folder ("Invalid hook call"), so every import of these, and of
// their subpaths (`nuqs/adapters/react-router/v7`, `react/jsx-runtime`), resolves to the erp install.
const SHARED = [
  'react',
  'react-dom',
  'react-router',
  'react-router-dom',
  'nuqs',
  'swr',
  'frappe-react-sdk',
  '@testing-library/react',
  '@testing-library/dom',
  '@testing-library/user-event',
]
const SHARED_IMPORT = new RegExp(`^(${SHARED.join('|')})(/|$)`)

/** Resolves a shared library as an import from the erp checkout's own frontend does: to an absolute path in its `node_modules`. */
function sharedFromErp(): Plugin {
  return {
    name: 'vet-shared-from-erp',
    enforce: 'pre',
    async resolveId(source, _importer, options) {
      if (!SHARED_IMPORT.test(source)) return null
      const found = await this.resolve(source, `${erp}/package.json`, { ...options, skipSelf: true })
      // Falling back to this app's own copy would load a second React without a word.
      if (!found) throw new Error(`${source} is a shared library but the erp checkout does not install it`)
      return found
    },
  }
}

export default defineConfig({
  plugins: [sharedFromErp(), react()],
  resolve: {
    alias: [
      { find: /^@vet\/ui$/, replacement: `${ui}/index.ts` },
      { find: /^@vet\/ui\/test-support$/, replacement: `${ui}/test-support/index.ts` },
      { find: /^@vet\/ui\/theme\.css$/, replacement: `${ui}/styles/theme.css` },
      // For `vi.mock` only: the file of @vet/ui that a test replaces (`lib/frappe-core`), by the path the package's own
      // modules import it with, which is the one the mock must name.
      { find: /^@vet\/ui-src\//, replacement: `${ui}/` },
    ],
    // The ES build of a library that imports React, so that the import goes through the resolution above.
    mainFields: ['module', 'main'],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    // The shared runner runs several jobs at once: a test that renders a long table with user events takes 5-9 s there.
    testTimeout: 15_000,
    setupFiles: ['src/test-support/vitest-setup.ts'],
    // The libraries of this app that import React are compiled with the tests, so their React is the shared one too.
    server: { deps: { inline: [/lucide-react/, /@tanstack\/react-table/, /yet-another-react-lightbox/] } },
  },
})
