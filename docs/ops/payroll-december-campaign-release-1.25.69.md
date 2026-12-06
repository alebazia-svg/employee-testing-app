# December payroll and campaign release 1.25.69

The release was installed and registered on 6 December 2026 after authenticated production checks. Runtime commit `fed25a59e6b8c06a70827fa712c00a01b9077752` was integrated in `8e6fb0c40e677ac52f415a22923da864b48a558f`. Public metadata and the ADMIN footer showed 1.25.69. The build timestamp was 15:24:29 UTC.

ADMIN retains the most recent usable December calculation with its verified campaign bonus and date while updated campaign evidence needs review. Costs unrelated to payroll no longer prevent using that retained calculation. Current approval requirements and review reasons still apply. The campaign card displays three summary amounts with product and employee rows in a single disclosure.

## Verification

- All 125 payroll, campaign, and source tests passed. The Linux amd64 image passed the compiled capability guard and its metadata was independently read from the exact image. On an isolated copy, a previously confirmed calculation through 3 December with ₽200 became the confirmed 5 December calculation with ₽900 after replay of 1C confirmation. A further source revision and reopening kept the 5 December calculation with its ₽900 and blocked approval while verification was pending.
- After installation, the live ADMIN page showed the retained calculation through 5 December at ₽394,636.58, including ₽900 in campaign bonus. The compact card showed ₽8,400 in sales and ₽300 pending. Its summary height was stable when opened. The two Supglass lens sales and their ₽200 pending amount appeared on the product row and in the employee breakdown. The verified calculation remained available after a fresh page load and saving remained blocked during campaign review.
- Magomed's authorized employee preview continued to show ₽600 in the campaign card and in salary composition. Production payment-calendar snapshots matched across 69 plans and 60 receipt records, including 54 verified files. The existing payment receipt rendered in ADMIN and the employee preview. Procurement approval and decline were exercised in the isolated database. At the production check there were no cards awaiting payment in the ADMIN calendar.
- Public health, the exact runtime revision and the active payroll source timer were independently confirmed. The successful campaign confirmation and second source revision were replayed locally on the copied records.

Guarded session `eb953d8d2a0a40ecbc271773bdd2fa8b` reached COMPLETE. The registered image was `sha256:a051675b62e23ae8987528ea7ab93bba520c5704c2aa2fd95a79e191e903f47b`. Both 1.25.68 and 1.25.67 rollback images were present and pinned. The exact deployed bundle was copied to the verified archive store.
