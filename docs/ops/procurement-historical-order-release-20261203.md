# Historical supplier payment reconciliation 1.25.43

Released and independently verified on 3 December 2026 on https://team.mobo-opt.ru. Public metadata and the authenticated ADMIN footer report 1.25.43, built at 01:44 MSK. The server checkout is `9bafe221fb99048c47c8f32b1f888b28b1817521`, included in the maintained release branch through `8d43eb5ef461d069f5af39208afcc4045b5e33f3`.

When an order leaves the recent 1C catalogue, the reconciliation now checks the exact order for its previously confirmed RKO. Only current 1C proof of the same order and the matching payment fingerprint can preserve the confirmation. The extra order lookup cannot allocate other payments. This compatible release changed no schema, Compose settings, or 1C extension.

Fresh 1C reads and the exact candidate returned the Tural request `PAY-20261013-738410` as fully paid, with 8,000 USDT credited from RKO `00OF-002084` and no amount outstanding. Production ADMIN history displayed that request and receipt. The approved payment tab showed zero overdue and no payments awaiting payment. The authenticated buyer preview showed the same November history entry, status, amount, document and receipt. In the isolated preview check, buyer and ADMIN preview displayed only the intended buyer's plans, scoped access to the receipt and rejected preview writes. The employee's separate live login was not used in production.

The regression suite for source and matching passed 67 tests. A broader run reproduced the same 54 pre-existing failures on the exact live base and candidate. TypeScript, the build, release metadata tests and compiled capability checks passed.

The guarded session `7d3c8fe56d0640ca95ac879989840de3` reached COMPLETE. The previous image is `sha256:792d7eb7881e925f24c67b7d9eedd4c85fb2bb9f5d0ec701fc5e290636befd8e`. The current verified image is `sha256:9a3d4599636ce2e452538554e68cb5ca2652d5226c4668bbc747a1aac2ff3301`, with 1.25.42 and 1.25.41 retained as verified reserves.
