# VET Design Board

Frappe app for the design board of VET Group: design tasks, their rounds, pins and comments, design SKUs and the
monthly points of designers. It runs on the same bench and site as ERPNext and `vet_erp` (repository
`Vet-Group/erp`), as recorded in ADR-13 of that repository. Its code lived in `vet_erp` (module VET Design) until it
moved here with its history; its DocTypes keep their names and tables, in the module VET Design Board.

- Requires: Frappe and ERPNext version 16 (`pyproject.toml`), and `vet_erp` (`required_apps` in `hooks.py`).
- Release: tag this repository (`vX.Y.Z`); the `erp` repository pins the tag in `infra/image/apps.json`, builds one
  image with every app and deploys it. This repository has no deploy of its own. Right after pushing the tag, open the
  pin pull request from an up-to-date `erp` checkout:

  ```
  python3 scripts/pin_app.py pin vet-design-board vX.Y.Z
  ```

  It changes that one line on a fresh branch of `erp` `main` and opens the pull request, listing the pull requests
  merged here since the previous pin and saying whether migrate has work (a patch, a DocType or another file the
  migrate fingerprint covers), which decides the deploy path. It only moves the pin forward; to go back, revert the
  pin pull request. The release reaches production in the next night deploy batch, where
  `python3 scripts/pin_app.py check` first lists any app tag that is still unpinned.
- Tests: `.github/workflows/ci.yml` builds a bench with Frappe, ERPNext and `vet_erp` at the `erp` release tag in
  `.github/erp-ref`, installs this app on a test site and runs `bench run-tests --app vet_design_board`; the contract
  check (`scripts/child_app_contract.py` of `erp`) and the pure tests (`pytest`, `vet_design_board/core` and
  `vet_design_board/tests/pure`) run without a site. The `erp` CI also
  runs the bench tests at the pinned tag, so a change in `vet_erp` that breaks this app fails there.
- No version range for `vet_erp` in `pyproject.toml`: the app declares the version of the `vet_erp` contract it needs
  in `vet_design_board/vet_contract.py` (`CONTRACT`), and the two CI runs above keep this app and `vet_erp`
  compatible (ADR-13).
- Local development: clone this repository into a folder, set `VET_DEV_APPS_SRC` to that folder and run
  `scripts/dev.sh up` and `bootstrap` in an `erp` checkout; the dev bench then uses this checkout instead of the tag.

## Frontend: the design space of the Workspace

The screens of the board (`frontend/`) are the Design space of the Workspace, the SPA of `vet_erp` (ADR-14 of the `erp`
repository). This repository ships no bundle: when the `erp` image is built, its shell compiles `frontend/src/space.tsx`
into its own build, so there is one React and one router. What this repository builds is the data of the space,
`vet_design_board/public/workspace/space.json` (git-ignored; written by `npm run build` from `src/space-data.ts`): the
space's id, label, icon, order, screens with the feature keys that show them, and the Ctrl+K read method
`vet_design_board.screens.design_board.palette`. `vet_erp` lists the spaces of the installed apps from those files.

The screens, under `/workspace` (`src/space-data.ts` says who sees which, `src/space.tsx` holds the routes):

| Screen | Path |
|---|---|
| Việc thiết kế: the designer's own tasks by deadline | `/design/queue` |
| Yêu cầu thiết kế: tasks to claim | `/design/requests`; the requests of before: `/design/requests/old` |
| A task: the versions beside each other, the hand-in, the decision | `/design/task/<name>` |
| Bảng thiết kế: every task, as a list, as pictures or as a grid | `/design/board` |
| Thư viện thiết kế: finished designs, as printed or on the product | `/design/library` |
| Điểm thiết kế | `/design/points` |
| Tải việc của nhóm | `/design/team` |
| Tổng quan thiết kế, Danh mục thiết kế | `/design/overview`, `/design/catalog` |

Links sent earlier keep working: `/design/board?task=<name>` leads to the page of the task, and `/design/templates`,
`/design/video`, `/design/orders` and `/design/internal` to the board of that kind (`src/space.test.tsx`).

- No `package.json` at the root, so `bench build` runs no yarn build here; the frontend is a folder of its own.
- The shared UI package `@vet/ui` (components, the colour rule for ESLint, the tokens) comes from the `Vet-Group/vet-ui`
  repository: `frontend/package.json` lists its release tarball, and `frontend/.npmrc` allows that one remote
  dependency (`allow-remote=root`, which npm 12 needs). UI fixes that other apps share go to `vet-ui`, not here. The
  install of React, the router, nuqs, SWR, the Frappe SDK and the peers of `@vet/ui` comes from an `erp` checkout: set
  `VET_ERP_DIR` to its root and run `npm ci` in its `frontend/` first. The libraries this app shares with the shell are
  exact versions equal to the ones in that checkout's `frontend/package.json` (this app's CI sets `VET_ALLOW_LEAD=1`
  so a library may move here first, inside a major; erp's `child-apps` job demands them equal, so the erp pin of the
  tag takes the same versions); `@vet/ui` may be a newer patch of the same 0.minor than the shell's
  (`npm run check:versions` fails on any other drift); the tests and the types resolve the
  shared libraries there, so there is one React.
- In `frontend/`: `npm ci`, then `npm run lint`, `npm run typecheck` (writes the git-ignored `tsconfig.erp.json`),
  `npm test` and `npm run build`; then `python -I scripts/check-space-file.py` checks `space.json` the way the Workspace
  server reads it. CI runs these against the `erp` release in `.github/erp-ref`, which must hold the shell's side of the
  contract (`@vet/ui`, the space loader).
- `src/erp-e2e-guard.test.ts` reads the persona e2e of the board and the partner access test of erp's `main` as text
  (CI checks `main` out as `VET_ERP_E2E_DIR`; locally it falls back to `VET_ERP_DIR`, so keep that checkout on a current
  `main`). It fails when the board no longer shows a text the e2e looks for, or lists other partner methods than erp's
  `ALLOWED`: update erp's e2e in the pin PR, and list the text or method in `PENDING_PIN` of the test until it merges.
- A screen added or renamed changes `src/space.tsx` and `src/space-data.ts` together (`src/space.test.tsx` fails when
  they disagree, or when a feature key is not one of the board's).

## What this app may use of `vet_erp`

`vet_erp` never imports this app: its guard BOARD-01 checks that. The other way, the app uses `vet_erp` only through
its child-app contract, `vet_erp.contract` (and `vet_erp.contract.testing` under `tests/`), whose names are listed in
`vet_erp/contract/surface.json` of `erp`. A name the board needs that the contract lacks is added on the `erp` side
first (a minor contract version), then `.github/erp-ref` and `CONTRACT` move to that release. CI runs
`scripts/child_app_contract.py` of `erp` on this app before the pure tests; run it locally beside an `erp` checkout:

```
python3 ../erp/scripts/child_app_contract.py .   # prints "no problem"
python3 ../erp/scripts/child_app_hooks.py .
```

What the board registers with `vet_erp` (the methods a design partner may call, its DocTypes in the store register,
its kept and partner files, My Work kinds, bell notices, personalized SKUs, saved views and the E2E seed) is plain data
in `vet_design_board/vet_contract.py`, outside the migrate fingerprint. `hooks.py` keeps only Frappe hooks, written out as
literals, and the two hooks of `vet_erp`'s store rule (`vet_design_scope_doctypes`, `vet_design_store_doctype`).

## Moving the board out of `vet_erp`

The first release with the board's code (the one after v0.0.1) and the `erp` release that drops it from `vet_erp`
deploy together, in one image:

- The method paths change from `vet_erp.vet_design.*` and `vet_erp.vet_workspace.screens.design_*` to
  `vet_design_board.*` and `vet_design_board.screens.design_*`. For one release the old paths still answer
  (`old_paths.py`, handed to Frappe as `override_whitelisted_methods`), and a partner may call the old path of a
  method of theirs. Drop `old_paths.py` the release after.
- The patch `patches/module_def.py` makes the Module Def VET Design Board before the DocTypes sync, where
  `install-app` or the migrate has not. No data moves: the tables stay, only the module of each DocType changes.
- Deploy only with no job of the board queued or running in RQ (the scheduled jobs `design_lark.send_digests` and
  `design_reminder.run` and the board's enqueued jobs name the old paths). The steps, the checks and the rollback are
  in `docs/runbooks/design-board-app.md` of the `erp` repository.
- `rehearsal.py` counts the board's rows and the records that point at them, before and after (`snapshot`,
  `compare`). `.github/rehearsal.sh` rehearses the move and its rollback on a test site (with `vet_erp` at
  `.github/erp-before-ref` before the move); CI no longer runs it, as the move runs in production since erp v0.6.51.
  A rehearsal on a copy of a real site is run by hand, never on production
  or the preview bench. The staging drills (downtime of a code-only deploy, the real `remove-from-installed-apps`
  rollback) are written in the same runbook and run by the owner's deploy window.

## Rules for changes

- Migrations add first and remove later: a release only adds fields, DocTypes and patches that fill them; dropping or
  renaming what code reads waits for the next release. A rollback runs the old image on the migrated schema, so the
  old code must still work on it.
- No synchronous `doc_events` on a DocType of `vet_erp`, ERPNext or Frappe (`"*"` included): such a handler is one
  `frappe.enqueue(...)` call and the job does the work. `tests/pure/test_hooks.py` runs `vet_erp`'s
  `scripts/child_app_hooks.py` on this app; the erp CI runs it on every child app.
- A change to a DocType JSON, a patch or `hooks.py` changes the migrate fingerprint, so its deploy takes the whole ERP
  to the maintenance page: batch it into the owner's scheduled deploys. A code-only change deploys without a migrate.
  A change to `vet_contract.py` alone is code-only.
