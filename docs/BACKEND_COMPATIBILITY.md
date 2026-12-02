# Backend compatibility and verification

This change preserves `web/` and `design-preview/`. The design preview remains a local mock application: its toast-only login/import/version/report controls do not make API requests. Backend readiness is verified through real HTTP end-to-end tests; connecting those preview controls is a separate frontend change.

## Implemented coverage

- Existing authenticated project ownership, registration/approval/audit, four record stages, material-to-recovery synchronization, immutable calculation versions, three existing Excel import types, Excel/PDF exports remain supported.
- Project metadata adds above/below-ground area, accounting period, primary energy systems and grid factor/year.
- `GET /api/standards/construction-machinery` and `/:standardNo`: supplied Appendix C machinery catalog (165 entries), including specification and available energy consumption. Unavailable values remain unavailable rather than zero.
- `GET /api/standards/transport-factors` and `/:standardNo`: supplied Appendix E transport catalog (16 entries).
- `GET /api/standards/transport-default-distance?materialName=...`: concrete 40 km, other materials 500 km.
- Transport records accept a project factor selector or standard number; standard machinery records resolve name/specification/energy from their selector. Conflicting selectors and unavailable energy choices are rejected.
- `GET/PATCH /api/projects/:projectId/reports/metadata`: report number, organizations, baseline dates, issue date and compiler/reviewer/approver, with project-owner authorization.
- `GET /api/projects/:projectId/reports/current/word`: DOCX with project information, four detail tables, four-stage summary, signatures, carbon/cost analysis tables and two embedded native charts.

## Calculation and compatibility

Transport factors use kgCO2e/(t·km); `transportEmission` divides by 1000 exactly once to yield tonnes. The verified example is 10 tonnes × 40 km × 0.334 / 1000 = 0.1336 tCO2e. Existing numeric project/import factor values retain their historical calculation behavior. Transport cost retains the existing distance × unit price / 10000 formula; its Word detail table converts stored ten-thousand-yuan amounts to yuan to match the supplied template. Construction record emissions remain kg, converted to tonnes in lifecycle summaries. Recovery appears once as a negative amount.

Original PRD owner-only projects and three import templates are retained. Mock preview mentions of shared editor/viewer roles, notifications and version comparison do not establish supported backend features; the original PRD explicitly excludes version comparison. No production deployment or database mutation was performed.

## Local database upgrade

Use the project's existing Prisma generation/schema update process against a backed-up, explicitly selected development database. New fields have defaults or are nullable. Production follows its existing PostgreSQL deployment procedure; do not apply the SQLite development schema directly to production.

The intermediate, unshipped implementation briefly divided standard transport factors twice. If anyone manually ran that intermediate code against a persistent database, review rows with `standardNo` before release: compare the stored factor to the selected catalog factor, recompute affected emissions, and correct the unit label to kgCO2e/(t·km). Existing version snapshots are immutable and must not be silently rewritten. No automated production data repair was run.

## Evidence

- Full server regression: 27 files, 112 tests passed, including 24 HTTP end-to-end cases.
- Shared calculation regression: 29 tests passed.
- HTTP cases cover legacy records/imports, ownership isolation, standard selections and arithmetic, report metadata roundtrip, version signatures and DOCX chart parts.
- DOCX tests inspect ZIP/XML package relationships, chart category/value data, signatures and finite summary values. Actual desktop Word/WPS visual rendering was not exercised in this environment.
