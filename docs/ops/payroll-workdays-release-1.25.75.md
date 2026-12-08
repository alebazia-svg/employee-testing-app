# Payroll workdays release 1.25.75

Installed over 1.25.74 at team.mobo-opt.ru on 2026-12-08. Runtime
`483e480ff6e16e1f01eafd9bb344d6043bb8b60e`, image
`sha256:a8cde948bdb5fc8d3e9ae56506b772fad8f0f36b936b4c152ba65b840f6bb9de`.

The workday correction flow accounts for confirmed missed QR days, allows
exclusion and restoration in open calculations, and blocks payroll-only
changes to a finalized period. The image had no migration changes.
Local tests covered all three departments, stale drafts, original attendance
preservation, and already finalized statements.

After deployment, all five finalized runs had equal checksums before and
after, including employee results, calculation details and adjustments.
The signed-in 16 December table showed Muhamed at 19,200 RUB, Astemir at
30,000 RUB due and a combined total of 305,200 RUB. The saved November
Astemir calculation remained 100,000 RUB for 21 days. Both approved
December corrections for Muhamed were present. Public and container
identity matched, health was OK, and the payroll sync timer was active.

Guarded session `55cca98769244a18a6246f3b264d0b19` reached COMPLETE.
The two pinned rollback releases are 1.25.74 and 1.25.73.
