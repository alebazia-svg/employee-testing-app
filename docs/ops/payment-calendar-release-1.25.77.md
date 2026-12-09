# Payment calendar continuity release 1.25.77

Installed and independently verified on 9 December 2026. Runtime commit
`8c2c537fa9c5ac563cf81c2308c6539ce03e2f31` was integrated in
`d42b671`; exact production base was 1.25.76 / `6a1329b2`.
Receipt capability was preserved. No schema or deployment configuration
changes were included.

- Existing complete 1C source rows survive portal-only approval changes when
  their lookup coverage is unchanged. Newly uncovered approved requests are
  visible separately while reconciliation is pending. The calendar exposes the
  dated saved forecast summary during refresh.
- The installed ADMIN calendar showed 1.25.77, the approved Cargo Yura card,
  its receipt section, and the saved forecast timestamp. Astemir's authenticated
  employee preview showed the delivery form on mobile and desktop. No test
  request or approval was written to production.
- The scheduled planning worker finished successfully at 14:37:50 MSK on the
  new release. The latest complete payment reconciliation visible during review
  was 14:31:05 MSK. Before and after installation, all 72 payment plans and
  60 receipt records matched, including 54 verified files and the Luxo match.
- In isolation, a delivery request was accepted with the source offline.
  Approval waited for a fresh read and committed once. The existing paid
  same-day delivery case and authenticated receipt upload and download passed.
  The exact previous image preserved pending requests in the local rollback drill.

Guarded session `70452bf1f3dc4931ae9b91e3346e786d` reached COMPLETE. The
registered image is
`sha256:06f34ee484ee3d2ca9dfc46b20b59763377e5f671aee5d22cd2287a46dc48cc8`.
The two previous verified images remain pinned.
