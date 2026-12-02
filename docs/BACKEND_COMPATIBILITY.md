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

The design-preview adaptation extends the original owner-only project model with project members (EDITOR/VIEWER), activity-ledger review states and account-approval notifications. Version comparison is not part of this adaptation; version change notes are supported. These are backend contracts: the preview's local mock handlers still require a separate frontend integration change.

## Design-preview API additions

- Registration accepts `displayName`, `organization`, `applicationReason`; admin account lists include these fields and `lastLoginAt`. Existing `remark` remains independent.
- Projects accept `outputValueWanYuan` and `workflowStatus` (`ACCOUNTING`, `IN_REVIEW`, `ARCHIVED`). `PATCH /api/projects/:id/workflow-status` accepts `{ "status": "IN_REVIEW" }`; this is a project label, not automatic record verification. Project lists include `recordCount`, per-stage counts and latest version.
- `GET /api/projects/:projectId/analysis/workspace` returns project information, factors, all four record sets and authoritative summaries in one response.
- Analysis adds `emission.emissionPerOutputValue` in tCO2e/万元 (`null` without positive output value). Cost adds `costStages[].costWanYuan`, `netCostWanYuan`, `unitAreaNetCostYuanPerM2` and `costPerEmissionYuanPerTCO2e`. Recovery residual value is a negative cost. The last indicator is `null` for nonpositive net emissions. Legacy cost fields keep their previous units and formulas.
- Material cost details add `type`, `totalPriceWanYuan`, `shareOfBuildCost` (percent) and `costPerEmissionYuanPerTCO2e`.
- `GET /api/projects/dashboard` aggregates only accessible projects: project/building-area/record totals, workflow status counts and six most recently updated projects. Project list entries expose `accessRole` (`OWNER`, `EDITOR`, `VIEWER`).
- `GET/POST /api/projects/:projectId/members` and `PATCH/DELETE .../members/:userId`: owner-only membership management; only approved accounts can be added as `EDITOR` or `VIEWER`. Editors may update project data; viewers may read project records, factors, analysis, versions and reports. Project deletion remains owner-only.
- `GET /api/projects/:projectId/ledger`: normalized four-stage records, sources, review states and totals in tCO2e. Record DTOs accept `dataSource` and `reviewStatus` (`DRAFT`, `PENDING_REVIEW`, `VERIFIED`). `PATCH .../ledger/:stage/:recordId/status` updates a scoped row; `POST .../ledger/submit` submits all draft rows in one transaction. Owner/editor write authorization applies; calculation totals still include all records regardless of review label.
- `GET /api/notifications?limit=50`, `GET /api/notifications/unread-count`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`: current account only. Approval/rejection and the corresponding notification are committed in one transaction. Repeated read requests are idempotent.
- `POST /api/projects/:projectId/versions` accepts optional `name` and `changeNote` (max 120/2000 characters); notes are stored in the immutable snapshot and returned by version lists/details. Empty-body legacy saves remain supported.

## Local database upgrade

Use the project's existing Prisma generation/schema update process against a backed-up, explicitly selected development database. New fields have defaults or are nullable. Production follows its existing PostgreSQL deployment procedure; do not apply the SQLite development schema directly to production.

The intermediate, unshipped implementation briefly divided standard transport factors twice. If anyone manually ran that intermediate code against a persistent database, review rows with `standardNo` before release: compare the stored factor to the selected catalog factor, recompute affected emissions, and correct the unit label to kgCO2e/(t·km). Existing version snapshots are immutable and must not be silently rewritten. No automated production data repair was run.

## Evidence

- Full server regression: 27 files, 112 tests passed, including 24 HTTP end-to-end cases.
- Shared calculation regression: 29 tests passed.
- HTTP cases cover legacy records/imports, ownership isolation, standard selections and arithmetic, report metadata roundtrip, version signatures and DOCX chart parts.
- DOCX tests inspect ZIP/XML package relationships, chart category/value data, signatures and finite summary values. Actual desktop Word/WPS visual rendering was not exercised in this environment.
