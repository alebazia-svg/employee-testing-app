# Payroll date correction release 1.25.76

Installed over 1.25.75 at team.mobo-opt.ru on 2026-12-09.
Runtime `6a1329b2d0f0a904c2529ad51fb417911894f89d`, image
`sha256:9730ed8ac27d83ee953c1f17a49c5f94cc16d471cbfbbde26285c507021c59fc`.

Administrators can select a confirmed date while correcting an approved
statement and save the exclusion in its draft. The release touches the
admin editor and draft payload. No migration or employee UI changes.

110 automated checks passed. The linux/amd64 candidate was exercised in
the authenticated admin workflow on an isolated database, including
persisting and reopening the draft. The same flow worked on production.
The draft revision records the 1 November exclusion for the requested
employee. Checksums of all five final runs and their employee results,
details, inputs and adjustments matched before installation and after
saving the draft. The production portal showed the expected version,
and the running image and public health endpoint passed verification.

Guarded session `0712aa16dc444afc8842d12a3dc82f42` reached COMPLETE.
The two pinned rollback releases are 1.25.75 and 1.25.74.
