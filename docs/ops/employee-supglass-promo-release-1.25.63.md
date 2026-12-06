# Supglass promotion release 1.25.63

The production portal was released on 6 December 2026 from runtime `28021e15beb82df2ab70a71fbcf7e1bee4f21841`. The integration commit is `f94cc8bb9bbccfb1b0a444b1a5df97c4827591eb`. The previous runtime was `36463a5a1498871e6ade918a5eaae554145f56f1` (1.25.60). The public build timestamp is `2026-12-06T11:52:22.201Z`.

## Scope

The 3–10 December retail promotion pays 100 ₽ per eligible Supglass protective glass or lens. The checked catalogue includes the iPad mini glass. Samsung 60 W stays at 500 ₽. The employee card lists the eligible products and the ADMIN card counts glasses and lenses separately. The existing receipt and report check, return reconciliation and sale notification apply to both groups. The release preserves the last verified proof and makes the expanded product scope recheckable in the existing snapshot table. The other payroll release is outside the runtime change.

The runtime patch changes `app/(dashboard)/admin/payroll/PayrollRetailPromo.tsx`, `app/(dashboard)/employee/payroll/EmployeeRetailPromoCard.tsx`, `lib/payroll-retail-promo.ts`, `lib/payroll-retail-promo-breakdown.ts`, `lib/payroll-retail-promo-live-store.ts`, `lib/payroll-retail-promo-live-view.ts`, `lib/payroll-retail-promo-snapshot.ts` and `lib/payroll-retail-promo-store.ts`. It also changes `tests/payroll-retail-promo.test.ts`, `tests/payroll-retail-promo-snapshot.test.ts`, `package.json` and `package-lock.json`.

## Verification

- TypeScript, 83 payroll tests, 41 focused tests, six metadata tests and the linux/amd64 production image build passed. The compiled capability inventory contained 193 routes and 275 assets. The isolated employee and read-only ADMIN preview covered glasses, a lens, the unread sale indicator, a linked return and the cached bonus after restarting with 1C unavailable.
- The VPS revision, public health, build timestamp, anonymous payroll rejection (`401`) and authenticated footer version matched. All 14 November accrual lines and 33 November and 15 December payout table rows matched the baseline. The checked retail manager's current ordinary pay and composition also matched. The saved procurement receipt opened in ADMIN and the read-only employee preview.
- The scheduled payroll source sync ran on the installed revision at 15:15 MSK and exited successfully at 15:16. The ADMIN view still showed the existing December review state and 900 ₽ from four glasses and one charger. The actual 6 December lens receipt had no posted retail report linked when checked, so that transaction could not verify a posted lens bonus in production. Its completed transition was exercised in isolation.

Guarded session `a812cf86bcd048a58d8386c8803abc46` reached `COMPLETE`. Registered image `sha256:dc235b4f1d1ee22984c0cfff8ff6ddbd2f547429e115f07a57705787ce1f4fdf`. Verified pinned reserves are 1.25.60 `sha256:b01e8a238c08c76dbb73d595fbca7d63f5c9941dd036174f9d4d7dfdecbd0a42` and 1.25.59 `sha256:1adfe18c551724947fc1a4935a89248ba2aa6c4fb366fc7f3d3c9780b81d190d`. The exact installed archive was retained in the approved archive store.
