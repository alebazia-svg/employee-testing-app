# Retail campaign payroll release 1.25.49

Released on 4 December 2026 on exact production base `f6e180f84056432f5b05df9f1bce07a33d972eed`.
Runtime `e68d2e589328b36e7529ade9f70ddeb8302dc2bf`, canonical integration `08f2ef997ec2e0877b9b149abfece8518e7def2b`.
Guarded session `2299d167b602469581cdfaec3fd302c4` reached COMPLETE with current image
`sha256:f3913867a3b6218b0505c026af003ed8c2e45a29b3ef7c448c82b1c1a1386dc5`.
The worker verified both previous rollback images, corresponding to 1.25.48 and 1.25.47.

The release adds the 3–10 December Moscow-time campaign for Magomed, Milana and Zukhra.
An eligible posted 1C sale is visible as a product-level bonus while the day is open.
The ADMIN card shows booked and pending amounts. The employee card shows a single product-level amount.
Closed sales enter the calculation once, the campaign products leave the accessory percentage base,
and the approved payroll run retains each employee's breakdown. Linked returns reverse the original bonus.
The release uses existing snapshot and payroll-run storage. Its diff contains only payroll campaign code,
tests and application version metadata.

Production ADMIN showed two Supglass sales for Magomed and an included 200 RUB bonus.
His payroll row moved from 12,727.21 to 12,847.21 RUB, reflecting the bonus and removal of the previous 80 RUB accessory commission.
Milana's charge of 500 RUB appeared as pending for the open 4 December date.
Her monthly calculation still used sales through 3 December. Both production employee previews showed one correct card,
including product, quantity and rate. Magomed's November payment history and the ADMIN Payments tab opened.
The anonymous live bonus request returned 401. The first scheduled source sync on the new release succeeded at 16:15 MSK.
Physical employee devices were outside this check. The close-to-final transition was tested in the isolated database with the real sale documents
while 4 December was open in production.

TypeScript, 163 tests, the Linux/amd64 build and compiled capability checks passed.
