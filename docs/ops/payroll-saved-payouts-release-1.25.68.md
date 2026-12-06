# Payroll saved payouts release 1.25.68

The December 6, 2026 release was installed and registered after authenticated production checks. Runtime commit `cfe1a83bf7a609e2d0c093bd2fec50cbe7af9846` was integrated in `f432ac803e642215ea82899f6a4775481b6ba8f2`. Public metadata and the ADMIN footer showed 1.25.68. The build timestamp was 14:40:29 UTC.

The ADMIN payouts tab displays the latest eligible saved payout table for the selected period and the time of its 1C reconciliation. It refreshes 1C in the background. The release uses existing archive storage.

## Verification

- All 196 tests passed, including 86 payroll tests. The built Linux amd64 image passed the compiled capability check. In isolated testing, a fresh visit after restarting the app and a simulated 1C failure kept the saved November table, amounts, and reconciliation time. Five employee sessions matched their read-only ADMIN previews for November and December.
- After installation, a fresh visit to November payouts immediately showed ₽286,000 due on December 16 and the 17:46 Moscow reconciliation time while the status indicated a background 1C refresh. Liana's payout row and cabinet showed ₽116,000 paid and ₽0 remaining.
- December accruals displayed preliminary amounts with the campaign reconciliation warning. The campaign card showed two Supglass lens sales, one posted in 1C and one from a receipt, with ₽200 pending. In Magomed's cabinet, the campaign card showed ₽600 and salary composition showed ₽500 confirmed. An existing procurement payment receipt rendered in ADMIN and the employee preview.
- Public health, the exact deployed revision and the active payroll source timer were independently confirmed. Future automatic closure after the payout date was outside this verification window.

Guarded session `9b21976a57ff42d996256e23306356ff` reached COMPLETE. The registered image was `sha256:f9a0f2a8a8055a8fada72eaea683bdf9360c0dcc6f80ff6ff41a0460231b4a73`. Both 1.25.67 and 1.25.66 rollback images were present and pinned. The exact deployed bundle was copied to the verified archive store.
