# Payment calendar release 1.25.79

Installed and independently verified on 11 December 2026. Runtime commit
`b7a898dda87dc91e98637c18e00f550f0b2554b7` was integrated in `b6bc899`.
The exact runtime base was 1.25.78 / `5ba6440`. The image was built from the
runtime commit so pending workday and migration changes on the integration
branch stayed outside this release.

- The calendar presents saved requests and dated verified evidence while fresh
  data arrives. A newly uncovered payment has its own status. Opening a request
  form uses the employee's saved supplier catalogue independently of payment
  reconciliation. Approval still requires current evidence.
- In the isolated scenario both roles saved requests with slow or unavailable
  1C. Approval waited for a successful read and committed once. Buyer edit and
  administrator cancellation persisted. The employee preview kept saving
  disabled.
- Production ADMIN and Astemir's authenticated read-only preview on phone and
  desktop showed the calendars and request forms. A saved receipt opened in
  both contexts. The actual employee sign-in and synthetic production
  submissions were outside the verification. Luxo appeared for advances and
  the saved supplier position showed no confirmed debt.
- Before and after installation, 77 requests and 64 receipt records matched,
  including 56 verified physical files and the existing Luxo reconciliation.
  The scheduled supplier catalogue refresh succeeded after installation.
- Guarded session `7292b8e9d5df40f29b433226991e77b6` reached COMPLETE. The
  registered image is
  `sha256:f3848115f948fc8173727b25c50766c7910be1f772e6d0cb2de07e057ebd4b14`.
  The two prior verified images remain protected.
