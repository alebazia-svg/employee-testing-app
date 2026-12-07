# Payroll archive and settlement release 1.25.72

Installed and independently verified on 7 December 2026. Runtime commit
`7a08fe90a9c7635d36af9b92deba5fae8c5923ee` was integrated in
`6ccd0e03a3c299c93e9818962fc88ba7b3ef8695`. The installation base was the
verified 1.25.69 image. The earlier 1.25.70 installation was rejected and rolled
back. This compatible release did not change database schema, deployment
settings, or the payroll source timer.

- Past months open with the actual payments table. The schedule heading changes
  when the selected month is closed. The payment statement and closure check
  use the same 100 RUB tolerance for verified cash differences, and the details
  retain the exact signed differences. The separate 1,000 RUB accrual-to-statement
  tolerance still flags discrepancies beyond the limit.
- The exact image closed September through the UI in an isolated copy and
  preserved the verified archive on reopening. On production, both 100 RUB
  differences and the zero payable balance were verified, and the closure
  button was enabled. The production month was left open. October and November
  totals and the retained December calculation with the verified campaign bonus
  were checked in ADMIN.
- In the production employee preview, the November statements for Magomed,
  Liana and Timur were checked along with Magomed's December campaign bonus.
  In the exact candidate, the employee session and ADMIN preview matched for
  five employees. On the isolated 17 December scenario, the scheduled reader
  held November open for unpaid wages and archived it after full payment.
- Before and after installation, five approved payroll runs, 71 payment
  calendar plans, 60 receipt records and 54 physical files matched. Public
  health, server source and the visible version matched. The payroll timer was
  active and its last execution succeeded before installation.

Guarded session `d1bf39a3a70b42bba72bf3169403bfb6` reached COMPLETE. The
registered image is
`sha256:53d4c654972b5e091a1ac101d31a3ef8b93627591bb1cf3b541a3f7e9359d8d6`.
The two pinned rollback images are 1.25.69 and 1.25.68.
