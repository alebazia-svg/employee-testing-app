# Employee live retail bonus release 1.25.59

Released to the production portal on 5 December 2026. Runtime `48da315fdcce21f0c0664da3bd2c287f75ebcfb2`, canonical integration `f613576ca2f08f6c45887abaa193cfed34052cfe`, previous production revision `108f8cd39a327748b983e88548c8761a13785e66`. Public build timestamp `2026-12-05T13:56:54.947Z` and authenticated footer version `1.25.59` matched the candidate.

## Scope

- A retail employee's December preliminary monthly total and first row in «Состав зарплаты» include verified campaign sales and returns ahead of normal day closing. Once the payroll cutoff covers a sale or return, that amount comes from the regular payroll estimate. The campaign card and new-sale indicator use the same verified sale data when available.
- The last verified campaign checkpoint survives an app restart. When 1C is slow or unavailable, the employee card uses the saved amount with «По данным на…». A completed background check is available on the next poll. The manual refresh button was removed. The read-only ADMIN employee preview does not save a checkpoint.
- The runtime diff contains eight campaign source files and two package version files. Payroll formulas, approved payroll, payment flows, the scheduled payroll source sync, Prisma schema, Compose and the 1C API contract are outside the diff.

## Checks

- TypeScript, 83 payroll tests, 34 focused checks and the linux/amd64 build passed on the final candidate. The compiled capability check covered 193 routes and 275 assets. The isolated demo exercised a glass sale, a charger sale, a linked return, closing-day reconciliation, January isolation, employee and read-only ADMIN preview parity, a cold restart during 1C failure, and subsequent recovery. A separate timed test verified the saved amount during a slow response and the new-sale signal on the following poll.
- The read-only December receipt sample before release found one qualifying receipt among 44 receipts from 1–5 December as of 16:26 Moscow time. The 200-receipt bound stayed in place. The isolated overflow case preserved the last verified checkpoint.
- Production health, source revision, version and anonymous payroll rejection (`401`) were verified. Before and after installation, all 14 ADMIN accrual rows and 32 payout rows matched. The settled live campaign summary also matched. In read-only employee previews, the campaign glass and charger bonuses appeared first in the composition at 200 and 500 RUB respectively. Ordinary composition rows matched the baseline for the glass participant. A nonparticipant's monthly pay, debt and campaign visibility matched the baseline. The payroll source timer was active and its last recorded run succeeded. Returns, restart fallback and fresh-sale transitions were exercised in isolation. Physical employee phones and an induced production 1C outage were outside verification.

Guarded session `f03d840bb83f4c86bf2484db61574f5b` reached `COMPLETE`. Registered image `sha256:1adfe18c551724947fc1a4935a89248ba2aa6c4fb366fc7f3d3c9780b81d190d`. Verified pinned reserves are 1.25.58 `sha256:b36d393315f75d1699be9afeae57ffed9be809508f3f4658e51804993a5f07c5` and 1.25.57 `sha256:bf9928ccfd72281d05e97f0ccdd8bde8b8efeb9e95429e91f8396e93aac8304b`. The exact installed archive was retained in the approved archive store.
