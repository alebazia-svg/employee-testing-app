# Payroll saved data on entry release 1.25.67

Installed and registered on 6 December 2026 after authenticated checks. Runtime commit `f717a84e5c1f76eba2bec34593025f09d763d5da` and integration commit `5394e1ed75b6300e3b2f2b250e620929854830ae`. Public metadata and the ADMIN footer showed 1.25.67. The build timestamp was 14:19:17 UTC.

The ADMIN accrual view reads the saved calculation and campaign data on entry with their verification times. The 1C refresh runs in the background. The independent ADMIN campaign cache uses the existing snapshot table. The owner confirmed that showing saved payouts on a fresh page load remains a separate change.

## Verification

- The committed Linux amd64 image passed the compiled-capability probe. The payroll, campaign, payment, visible refresh and release suites passed 169 tests. In the isolated preview, a process restart and simulated source outage preserved the saved accrual amount, campaign quantities, pending bonus and verification times.
- The production November payout plan still showed ₽286,000 due on 16 December and a ₽0 balance for Liana. December accruals and campaign verification times appeared. A production reload restored two lenses and ₽200 while the campaign request ran in the background.
- Authorized employee previews showed ₽116,000 paid and ₽0 remaining for Liana in November. Magomed's December card showed two lenses and a total campaign bonus of ₽600. His payroll composition included ₽500 in confirmed campaign bonus. An existing procurement receipt rendered in ADMIN and the employee preview.
- Public health, the exact deployed revision and the active payroll source timer were independently confirmed. Future automatic closure after the payout date was outside this verification window.

Guarded session `c1d4919e47054f17b446575a73d79f74` reached COMPLETE. Registered image `sha256:d71d318cce9b7bee8ff3e640bff0e5c78f72bfa8f80c8709a3199603d5fda5a6`. The 1.25.66 and 1.25.65 rollback images were present and pinned. The exact deployed bundle was copied to the verified archive store.
