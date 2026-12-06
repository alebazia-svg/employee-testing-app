# Payroll and Supglass release 1.25.65

Deployed and registered on 6 December 2026. Runtime `e7e57eea54ad5c09f7efc5e860a32ef3481cb8fe`, maintained integration `dcc7bdb07272a0527ca6ad1359d67286000deaa7` and authenticated footer version `1.25.65` matched the public build metadata (`2026-12-06T13:09:51.964Z`) and VPS checkout. The guarded recovery first restored the already verified 1.25.63 runtime `28021e15beb82df2ab70a71fbcf7e1bee4f21841` over the unregistered 1.25.64.

## Verification

- The production November payout plan, 1C reconciliation and sampled closed balances matched their respective employee cards in read-only ADMIN preview. December accruals opened during campaign review with the source date, preliminary status and approval guard visible.
- A normal source recheck rebuilt earlier daily snapshots and showed the campaign proof through 5 December independently of receipts still awaiting payroll. A separate authenticated read returned the retained proof with approval blocked. Retail manager previews covered a receipt shown on the promotion card before payroll inclusion and an already verified charger bonus. An isolated end-to-end run checked the same sale after a posted report, stable read markers, a linked return, and November preview parity.
- The public health endpoint, authenticated and anonymous payroll access, production version and exact commit were checked before registration. Local automatic settlement passed across two months. The production timer was active. A future automatic month closure was outside this verification window.

Guarded session `a4f9a0e6144342ac8ad8d4c7de700e9f` reached `COMPLETE`. Registered image `sha256:2e353de22a299b54bee09560e0ee89567ade61570ddedb97d05bb1d721a5cca5`. Protected and pinned rollback images are 1.25.63 and 1.25.60. The exact installed bundle is retained in the verified archive store.
