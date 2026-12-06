# Payroll refresh release 1.25.66

Installed and registered on 6 December 2026 after authenticated production checks. Runtime commit `de61155867b6d38662e89b4840cf111c7c36b905` and integration commit `af670cfc07dc737629b660c5ef8b33d5c3816261`. The public release metadata and ADMIN footer displayed 1.25.66. The build timestamp was 13:54:04 UTC.

The release stabilizes the ADMIN payroll tabs during reads and separates posted sales and receipts in the campaign summary. The isolated runtime diff contains the approved payroll UI changes and package versions. The existing Compose, startup and Prisma files match 1.25.65.

## Verification

- The committed Linux amd64 image passed the compiled-capability probe. The payroll, campaign, payment, visible refresh and release suites passed 169 tests. Delayed local reads showed placeholders on first load, and retained two lens sales and ₽200 during refresh and after a simulated source failure.
- The production November payout plan still displayed ₽286,000 due on 16 December and a ₽0 balance for Liana. The December working accrual and campaign-review warning opened. The ADMIN campaign summary displayed two lenses, one posted in 1C and one still recorded by receipt, with ₽200 awaiting inclusion.
- Authorized employee previews showed Liana's ₽116,000 paid and ₽0 remaining for November. Magomed's December campaign card showed two lenses and ₽600 in total, while the verified payroll composition displayed ₽500 in campaign bonus. A saved procurement receipt rendered in both ADMIN and Astemir's employee preview.
- Public health, the exact deployed revision and the active payroll source timer were independently checked before confirmation. A future automatic month closure was outside this verification window.

Guarded session `d04f55ef1fac431a8b1f9d34cda2d3b7` reached COMPLETE. Registered image `sha256:7378746cd53da8d6dfad0e5c27e010967f768b016e73fde60cac1f0701730538`. The verified rollback images for 1.25.65 and 1.25.63 were present and pinned. The exact deployed bundle was copied to the verified archive store.
