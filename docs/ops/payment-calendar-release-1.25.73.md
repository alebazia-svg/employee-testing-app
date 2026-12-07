# Payment calendar release 1.25.73

Installed and independently verified on 7 December 2026. Runtime commit
`77af055e8c7b59e67dc60948a55dc7740a461920` was integrated in
`75facf7` on top of the maintained branch. The image was built from exact
production base `7a08fe90a9c7635d36af9b92deba5fae8c5923ee` (1.25.72), with
receipt capability enabled. No migrations or deployment configuration changes
were included.

- The existing planning timer completed successfully on the new image and
  published a complete, usable reconciliation at 18:54:40 MSK. The ADMIN
  calendar showed the previous successful reconciliation while awaiting
  refresh, then the short current status. An already-loaded navigation label
  retained the older status until a page reload.
- The authenticated ADMIN calendar showed 1.25.73 and opened the supplier
  payment form. A pending request showed its receipt section and approval
  control. No production request was submitted, approved, cancelled or paid.
- Astemir Tokhov's ADMIN preview showed the updated buyer calendar in mobile
  and desktop frames. The desktop form selected Luxo for an advance from the
  actual supplier list. The debt filter excluded Luxo and the supplier card
  showed zero debt. The preview blocked saving.
- The audited contents of all 71 plans and 60 receipt records matched before
  and after, including 54 verified physical receipt files and the existing
  Luxo payment allocation. The old reader hit its settlement-link scope
  limit during baseline collection, so the baseline used the candidate reader
  with PostgreSQL read-only access and 1C GET calls. The post-install snapshot
  used the installed reader.

Guarded session `9014b1a41a734d59b3cbbb8666201a71` reached COMPLETE. The
registered image is
`sha256:97c4b1db0220390572b0134458c0ae9d6e55947c05cdc6c218ab990330c8ca74`.
The two pinned rollback images are 1.25.72 and 1.25.69.
