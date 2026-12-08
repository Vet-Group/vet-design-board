# VET Design Board

Frappe app for the design board of VET Group. It runs on the same bench and site as ERPNext and `vet_erp`
(repository `Vet-Group/erp`), as recorded in ADR-13 of that repository.

- Requires: Frappe and ERPNext version 16 (`pyproject.toml`), and `vet_erp` (`required_apps` in `hooks.py`).
- Release: tag this repository (`vX.Y.Z`); the `erp` repository pins the tag in `infra/image/apps.json`, builds one
  image with every app and deploys it. This repository has no deploy of its own.
- Tests: `.github/workflows/ci.yml` builds a bench with Frappe, ERPNext and `vet_erp` at the `erp` tag in
  `.github/erp-ref`, installs this app on a test site and runs `bench run-tests --app vet_design_board`.
  The `erp` CI also runs these tests at the pinned tag, so a change in `vet_erp` that breaks this app fails there.
- No version range for `vet_erp`: it has no version number kept in step with the `erp` releases, so a range would
  check nothing. The two CI runs above are what keep this app and `vet_erp` compatible (ADR-13).
- Local development: clone this repository into a folder, set `VET_DEV_APPS_SRC` to that folder and run
  `scripts/dev.sh up` and `bootstrap` in an `erp` checkout; the dev bench then uses this checkout instead of the tag.
- `vet_erp` never imports this app; this app calls only the entry points of `vet_erp` that the `erp` guards list.
