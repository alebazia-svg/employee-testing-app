# ADMIN payroll payouts 1.25.42

Released and independently verified on 2 December 2026 in Moscow. The public portal reports 1.25.42, commit `f9f66afa5b48ceb80e1f8ba3937114e3fa2a1d5a`, built at 02:06 MSK. The running image is `sha256:792d7eb7881e925f24c67b7d9eedd4c85fb2bb9f5d0ec701fc5e290636befd8e`. The maintained deployment branch incorporates the release via merge `11ee41ddc07ad9d95939acc932fbbfc273525e6a`.

The exact production base was 1.25.41 / `347008c90c97c9dd68ee0a52914e50670306efe4`. The compatible release changed the ADMIN payroll payout view and its read-only reconciliation. The worker preserved the existing receipt capability and verified health, the image, the server commit and protected routes. The session reached COMPLETE with 1.25.41 and 1.25.40 retained as verified reserves. The release included no database migrations or 1C extension changes.

## November reconciliation

| Item | Confirmed amount |
| --- | ---: |
| Issued on 25 November | 10,000 RUB |
| Issued on 1 December | 432,000 RUB |
| Remaining for 1 December | 0 RUB |
| Remaining for 16 December | 306,000 RUB |
| Issued for November in total | 576,000 RUB |
| Advances included in issued total | 134,000 RUB |

Fresh 1C cash and ledger data reconciled to the approved November snapshot for all 14 employees. The authenticated ADMIN screen showed the same totals and the new per-date issued footer. The payments view showed Bela's 50,000 RUB still due on 16 December, Astemir's 50,000 RUB advance from 29 November, Diana's 12,000 RUB portal cash balance and Tatyana's 15,000 RUB due on the 16th. The Muhamed card showed 54,000 RUB accrued and issued, comprising a 24,000 RUB advance and a 30,000 RUB issue. The Marat card showed the 25 November receipt for 10,000 RUB and no remaining payout in the plan. Its existing balance warning is driven by the 1C credit of 10,000 RUB already present before deployment and remains in the detailed card.

The build, TypeScript, payroll, Finbox and release metadata checks passed. In an isolated database, the employee salary screen and its ADMIN read-only preview remained equivalent on the baseline and candidate, including the feature-disabled, identity and write boundaries. The employee payroll UI was outside the release. A test receipt with an unclear purpose produced a partial total and a document-specific notice. No test receipt was created in production.
