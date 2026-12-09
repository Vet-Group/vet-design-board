import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";
import { erpFrontend } from "./scripts/erp-dir.js";

// FE-02 (colours come from the tokens of @vet/ui only) is the rule of the erp checkout, so both repositories apply one.
const { noHardcodedColors } = await import(
	pathToFileURL(resolve(erpFrontend(), "eslint-rules/no-hardcoded-colors.js")).href
);

const RELATIVE = "Import by a relative path: the Workspace shell maps `@` to its own src, not this app's.";
const UI_FILES = "(^|/)packages/ui(/|$)|^@vet/ui/(?!test-support$|theme\\.css$)";
const UI_MESSAGE = "Import from `@vet/ui` (or `@vet/ui/test-support` in a test), never from a file of it.";

export default tseslint.config(
	{ ignores: ["node_modules", "dist"] },
	js.configs.recommended,
	...tseslint.configs.recommended,
	{
		files: ["src/**/*.{ts,tsx}"],
		languageOptions: { ecmaVersion: 2023, globals: globals.browser },
		plugins: { vet: { rules: { "no-hardcoded-colors": noHardcodedColors } } },
		extends: [reactHooks.configs.flat.recommended],
		rules: {
			"vet/no-hardcoded-colors": "error",
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{
							// The shell compiles these files with its own `@` (its `src`): the imports are relative.
							regex: "^@/",
							message: RELATIVE,
						},
						{
							// The test-only alias of the file a test replaces (see vite.config.ts); production code names none.
							regex: "^@vet/ui-src/",
							message: "`@vet/ui-src` is for `vi.mock` in tests only.",
						},
						{
							// The shared code is `@vet/ui`; the files of the erp checkout are never reached by their path.
							regex: "(^|/)packages/ui(/|$)|^@vet/ui/(?!test-support$|theme\\.css$)",
							message: "Import from `@vet/ui` (or `@vet/ui/test-support` in a test), never from a file of it.",
						},
					],
				},
			],
		},
	},
	{
		files: ["*.config.{js,ts}", "scripts/**/*.{js,mjs}"],
		languageOptions: { globals: globals.node },
	},
	{
		// Test fixtures contain colour strings on purpose, to prove the rule catches them.
		files: ["src/**/*.test.ts", "src/**/*.test.tsx"],
		rules: {
			"vet/no-hardcoded-colors": "off",
			"no-restricted-imports": [
				"error",
				{
					patterns: [
						{ regex: "^@/", message: RELATIVE },
						{ regex: UI_FILES, message: UI_MESSAGE },
					],
				},
			],
		},
	}
);
