# Retail campaign summary layout release 1.25.51

Released on 4 December 2026. Runtime `3034cadad11cbed7584a9c545f7f510fc5cb3271` is based on the exact live commit `7b267e1aaa6ef1106c1f38f56ad16c6a1f3ef856`. The maintained integration is `603d70f082b41ba2c6716b370353ebdd445061f0`.

The application diff contains one admin component, `PayrollRetailPromo.tsx`, plus version metadata. The summary has four aligned metrics when wide, two columns when narrow, matching product-label capitalization, and an 11 px 1C date caption. The payroll calculation, APIs, 1C client, employee screens and persistence are byte-identical to the base.

Verified both layouts and keyboard disclosure locally. In production the four values shared the same baseline and the caption rendered at 11 px. The monthly overview totals and all 14 displayed employee amounts matched the pre-release screen. The admin cards showed realizations 00OF-014386 and 00OF-014388 for Magomed and 00OF-014414 for Milana. Employee previews still showed 200 RUB for two glasses and 500 RUB for one Samsung charger. The isolated employee and preview API responses matched for all three participants.

The Linux/amd64 build, 158 tests, compiled capability checks, and production health passed. Guarded session `98dfd66e78b547a8bfb00c247a865d23` reached COMPLETE and registered `sha256:14eb1f85d1b0000800b2634f17b9c1a67ebeb8d66db9cf9e9d6eef687d21ce88`. Verified rollback images for 1.25.50 and 1.25.49 were retained.
