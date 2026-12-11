# September payroll reconciliation release 1.25.80

Installed over 1.25.79 at team.mobo-opt.ru on 2026-12-11. Runtime
`84d05d2f48a98523f1c1a7e4598a40015662d403`, image
`sha256:5e79049ac05194c585527e05739fb5ffa8aa025f4d3c8d4b31ed5e529dac2c97`.

The exact corrected line of 1C movement No. 00OF-000130 is recognized as
November workdays. The former verified amount remains accepted in historical
evidence. The release includes the matching-rule test and version metadata.

The local baseline passed a build and 120 tests. An exact-image comparison
against a copy of the captured 1C evidence reproduced the original September
reconciliation with no blocked rows. The authenticated ADMIN flow recorded
revision 2 after installation and showed the saved status after reopening
September. All 13 employee rows had zero payable balance. Checksums of the five
approved payroll statements matched before installation and after recording
the reconciliation. The affected employee's November ADMIN preview displayed
the calculation, and the normal and preview payroll readers returned identical
confirmed responses. The payroll sync timer was active. No 1C writes occurred.

Guarded session `71d14729a381426f85a97036ef65fcf6` reached COMPLETE after
independent verification. Protected rollback releases are 1.25.79 and 1.25.78.
