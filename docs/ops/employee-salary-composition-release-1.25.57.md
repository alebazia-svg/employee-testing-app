# Employee salary composition release 1.25.57

Released to the production portal on 5 December 2026. Runtime `6670df462f3fe99ba09c33493b96d4851dd3cf6e` and integration `7a0b073` carry the same patch. Production base `823db2db42a457cd78b0a4b4fc5cabc0c3a60f0a`. Public build timestamp `2026-12-05T12:30:41.004Z` and authenticated footer version `1.25.57` verified.

- The employee's preliminary payroll breakdown uses «Состав зарплаты» and lists the nonzero campaign bonus already included in the estimate as its first row. The displayed monthly sum and order of ordinary earnings are preserved. The runtime patch changes only `PersonalPayrollClient.tsx` and package version metadata.
- TypeScript, 182 automated checks, Linux amd64 build and compiled capability checks passed. The isolated employee and read-only ADMIN preview showed the same 200 RUB first row. The campaign card showed 700 RUB including more recently verified sales.
- In production, Magomed and Milana's read-only employee previews showed 200 and 500 RUB respectively as the first row. Magomed's displayed monthly sum and other rows matched the baseline. The three participants' ADMIN payroll rows matched the pre-release values. Zukhra's salary displayed without a zero bonus row. The anonymous campaign API returned 401. Physical employee phones were outside verification. The UI-only patch affects no background job.

Guarded session `4c1c317eda2642ca95b2400c2d0c3eea` reached `COMPLETE`. Registered image `sha256:bf9928ccfd72281d05e97f0ccdd8bde8b8efeb9e95429e91f8396e93aac8304b`. Previous image `sha256:14d205e1833dcb91eac0dc7ee5a11a5e3e8ac4306a1a90b7efa94d7477962bbe` and the verified 1.25.55 image remain the pinned rollback reserves.
