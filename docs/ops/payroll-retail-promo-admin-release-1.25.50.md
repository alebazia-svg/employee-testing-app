# Retail campaign admin payroll release 1.25.50

Released on 4 December 2026. The runtime commit is `7b267e1aaa6ef1106c1f38f56ad16c6a1f3ef856` on the exact production base `e68d2e589328b36e7529ade9f70ddeb8302dc2bf`.
The maintained branch integrates it at `df5f69befa8b98e8d65fb4a32e80b1399f04b7fd`.

- Admin payroll shows posted sales through the current 1C read separately from the payroll calculation date. The employee rows show product, quantity, sales value, and the bonus status. The realization documents are in the manager cards.
- Production admin verified sales through 4 December, two glasses and one charger for 4,200 RUB, with 200 RUB included and 500 RUB pending. Magomed's card showed 00OF-014386 and 00OF-014388, and Milana's showed 00OF-014414. Their monthly amounts were 12,847.21 RUB and 9,268.30 RUB, matching the pre-release amounts. Zukhra's row showed no campaign sales.
- Production read-only employee previews showed two glasses at 100 RUB for Magomed and one Samsung 60 W charger at 500 RUB for Milana. Isolated authenticated API checks matched the employee endpoint and admin employee preview for all three participants and verified that the new document and revenue fields stay in the admin summary. Physical employee devices were outside the check.
- TypeScript, 158 tests, the Linux/amd64 build, compiled capability checks, and production health passed. The admin live endpoint returned 401 without a session. The release contains no schema, migration, payroll calculation, or employee screen changes.

Guarded session `62c24bcc2b14495cbf89b72bd40a8814` reached COMPLETE and registered image `sha256:e18857a65de8f54db176174ace43930e362f2011159b40630283db8502f35ded`. Versions 1.25.49 and 1.25.48 are retained as verified rollback images.
