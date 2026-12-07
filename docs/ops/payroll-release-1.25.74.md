# Payroll release 1.25.74

Installed and independently verified on 2026-12-07 at team.mobo-opt.ru.

- Replaced 1.25.73 (`77af055e8c7b59e67dc60948a55dc7740a461920`).
- Runtime: `6e8c2b136a3c63bec1f8e3c46bd38ed707e4b908`.
- Registered image: `sha256:01a41b128a05349a556567e878d0e6bc7a85c2f962193055da02b184ed64c3dc`.
- Guarded session `91a25d3e4f8a4cfc9c04ad1ac88b2459` reached COMPLETE. Verified reserves are 1.25.73 and 1.25.72.

The signed-in ADMIN portal showed the version, a 12,000 RUB payout for
Muhamed Kumykov's December workdays in the December 16 column, and
298,000 RUB due for that date. November was open with 286,000 RUB due.
Public health and runtime identity matched. The payroll source-sync timer
was active and its last result was successful.

The exact image was also tested against isolated production-derived data
on desktop and phone. In a simulated December 17 replay, a November
balance of 15,000 RUB kept the period open. After full payment it
automatically archived with no remaining balance, including the scenario
where the separate December payout was already recorded. The change is
limited to the ADMIN payment display and does not change employee payroll
calculations or introduce database migrations.
