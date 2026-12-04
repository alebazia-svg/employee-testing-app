# Employee cash issue card 1.25.47

Installed and registered on 4 December 2026 (Moscow). Production revision
`12ce38380798c0edb6d8da17dfb9c74050ddc766`, integrated in `7cd4bd0`.
Public metadata and the authenticated ADMIN footer agreed on 1.25.47, built
3 December 2026 at 20:01 MSK. Both public health endpoints returned OK.

The portable change is limited to the existing cash issue row and details:
display the existing 1C request number and shorten the instruction. The
release has no API, permission, delivery, accounting, migration, or startup
changes.

- Before installation: 17 focused tests passed. On the exact candidate, the
  employee and ADMIN phone view for the same isolated cashier showed matching
  row, details, partial-issue amounts and copy, and matched on refresh failure,
  recovery, and no longer required. ADMIN rejected POST to the read resource.
- After installation: authenticated employee preview opened for Milana
  Chechenova (retail) and Liana Khurzo­kova (wholesale). No active issue card
  appeared in either checked view. The populated state was verified in the
  isolated candidate, not against a live 1C issue.
- Session `fe3d2e5354f847f49d04df7a1f575e83` reached COMPLETE. Registered
  image `sha256:988f76687e4872a6a725c5a7f341e8acbc5bed914bb7ce11975cb497a6e5c1c1`.
  Verified rollback reserves 1.25.46 and 1.25.45 remain protected. The exact
  archive is retained in the build host's verified archive store.
