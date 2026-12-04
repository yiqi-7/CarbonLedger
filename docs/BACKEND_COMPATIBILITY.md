# Backend compatibility and verification

The repository now ships a single frontend, `design-preview/`, fully wired to this API; the legacy `web/` workspace was removed.
Backend readiness is verified by real HTTP end-to-end tests plus `npm run smoke:ui`, which drives the browser against a running API.

## Implemented coverage

- Existing authenticated project ownership, registration/approval/audit, four record stages, material-to-recovery synchronization, four Excel import types (materials, transport, construction, recycling), and Word/PDF/Excel report exports remain supported.
- Project metadata adds above/below-ground area, accounting period, primary energy systems and grid factor/year.
- `GET /api/standards/construction-machinery` and `/:standardNo`: supplied Appendix C machinery catalog (165 entries), including specification and available energy consumption. Unavailable values remain unavailable rather than zero.
- `GET /api/standards/transport-factors` and `/:standardNo`: supplied Appendix E transport catalog (16 entries).
- `GET /api/standards/transport-default-distance?materialName=...`: concrete 40 km, other materials 500 km.
- Transport records accept a project factor selector or standard number; standard machinery records resolve name/specification/energy from their selector. Conflicting selectors and unavailable energy choices are rejected.
- `GET/PATCH /api/projects/:projectId/reports/metadata`: report number, organizations, baseline dates, issue date and compiler/reviewer/approver, with project read authorization for `GET` and project write authorization for `PATCH`.
- `GET /api/projects/:projectId/reports/current/word`: DOCX with project information, four detail tables, four-stage summary, signatures, carbon/cost analysis tables and two embedded native charts.

## Calculation and compatibility

Transport factors use kgCO2e/(t·km); `transportEmission` divides by 1000 exactly once to yield tonnes. The verified example is 10 tonnes × 40 km × 0.334 / 1000 = 0.1336 tCO2e. Existing numeric project/import factor values retain their historical calculation behavior. Transport cost retains the existing distance × unit price / 10000 formula; its Word detail table converts stored ten-thousand-yuan amounts to yuan to match the supplied template. Construction record emissions remain kg, converted to tonnes in lifecycle summaries. Recovery appears once as a negative amount.

The design-preview adaptation extends the original owner-only project model with project members (EDITOR/VIEWER) and account-approval notifications. Project access is controlled by `PROJECT_ACCESS_MODE`: the default `shared` lets every approved account read and write all projects, while `owner` restores per-member isolation. Deleting a project and managing members remain restricted to the project creator (administrators may also act in `shared` mode). Calculation versions and the draft/review ledger workflow were removed: records are authoritative on save, and review responsibility lives in the report signature block (compiler / reviewer / approver).

## Design-preview API additions

- Registration accepts `displayName`, `organization`, `applicationReason`; admin account lists include these fields and `lastLoginAt`. Existing `remark` remains independent.
- Projects accept `outputValueWanYuan`. The project workflow label was retired: `PATCH /api/projects/:id/workflow-status` returns 404 and project responses no longer include `workflowStatus` (the database column is retained but unused). Project lists include `recordCount` and per-stage counts.
- `GET /api/projects/:projectId/analysis/workspace` returns project information, factors, all four record sets and authoritative summaries in one response.
- Analysis adds `emission.emissionPerOutputValue` in tCO2e/万元 (`null` without positive output value). Cost adds `costStages[].costWanYuan`, `netCostWanYuan`, `unitAreaNetCostYuanPerM2` and `costPerEmissionYuanPerTCO2e`. Recovery residual value is a negative cost. The last indicator is `null` for nonpositive net emissions. Legacy cost fields keep their previous units and formulas.
- Material cost details add `type`, `totalPriceWanYuan`, `shareOfBuildCost` (percent) and `costPerEmissionYuanPerTCO2e`.
- `GET /api/projects/dashboard` aggregates projects visible to the caller: project count, total building area, record total and the six most recently updated projects. Project list entries expose `accessRole` (`OWNER`, `EDITOR`, `VIEWER`).
- `GET/POST /api/projects/:projectId/members` and `PATCH/DELETE .../members/:userId`: creator-only membership management (administrators may also act in `shared` mode); only approved accounts can be added as `EDITOR` or `VIEWER`. In `owner` mode editors may update project data and viewers may read project records, factors, analysis and reports. Project deletion is restricted the same way as membership management.
- Record DTOs share the `dataSource` metadata field; `reviewStatus` was removed together with the ledger module (`GET /ledger`, `PATCH .../status`, `POST .../submit`). Totals always include every saved record.
- `GET /api/notifications?limit=50`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`: current account only. Approval/rejection and the corresponding notification are committed in one transaction. Repeated read requests are idempotent.
- `GET /api/projects/:projectId/reports/snapshots` lists the last 50 export snapshots (`reportNumber`, `dataFingerprint`, `createdAt`). Every report export writes one row with the full data snapshot; the fingerprint is the SHA-256 (first 12 hex chars) of the business data only, so identical data yields an identical fingerprint. `POST /versions` and the version report endpoints were removed.

## Local database upgrade

Use the project's existing Prisma generation/schema update process against a backed-up, explicitly selected development database. New fields have defaults or are nullable. Production follows its existing PostgreSQL deployment procedure; do not apply the SQLite development schema directly to production.

The intermediate, unshipped implementation briefly divided standard transport factors twice. If anyone manually ran that intermediate code against a persistent database, review rows with `standardNo` before release: compare the stored factor to the selected catalog factor, recompute affected emissions, and correct the unit label to kgCO2e/(t·km). Export snapshots are append-only and must not be rewritten. No automated production data repair was run.

## Evidence

- Full server regression: all unit suites (`server/src/**/*.spec.ts`) and HTTP end-to-end suites (`server/test/**/*.e2e-spec.ts`) pass.
- Shared calculation regression: the `packages/shared` Vitest suite passes.
- HTTP cases cover legacy records/imports, ownership isolation, standard selections and arithmetic, report metadata roundtrip, report signatures and DOCX chart parts.
- DOCX tests inspect ZIP/XML package relationships, chart category/value data, signatures and finite summary values. Actual desktop Word/WPS visual rendering was not exercised in this environment.
