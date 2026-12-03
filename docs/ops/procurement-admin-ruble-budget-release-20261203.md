# ADMIN procurement ruble budget 1.25.46

The public portal and authenticated ADMIN calendar report 1.25.46, built on 3 December 2026 at 19:04 MSK. Runtime revision `1e7115888a31bee74e46a5dbafb67ea232116740` was built from exact verified production base 1.25.45 / `3e0c5e7742d996f7c3f17b854986bfa14738abe7`. Integration into the maintained branch is `8974b1845b349b3cd36ccb4b354c3867878badb2`.

In the ADMIN approval and awaiting-payment tables, eligible USDT and CNY rows now show their saved ruble budget under the foreign amount. The partial-payment row labels the budget as covering the whole request. The preparation column, rate, document actions, reconciliation, and history keep their existing behavior. Employee screens and their ADMIN previews have no changed row or action. No schema, Compose, AIAgentAPI, or business-data updates were part of the release.

The real calendar component on isolated data showed both active tabs, unknown preparation, and partial payment. The exact candidate passed 32 preparation and list tests, six metadata tests, Docker build, type checks, and compiled capability checks. The produced browser chunk contains the active row label.

Authenticated production checks found no active USDT or CNY requests. The one awaiting-payment request, В12, still displayed 77,400 RUB and a pending receipt. The existing QR note about unconfirmed fresh data was visible. The history card for Карго Юра showed full payment of 2,240 USDT from RKO 00OF-002249 and opened the saved receipt. No test requests or payment actions were submitted in production.

The guarded session `e715e61280234e9e8a6cd753b7658b5d` reached COMPLETE. Current image `sha256:5a4b5be407eec438459941f71914c17f37ce211fb4288e04386a42031f4753eb` replaced `sha256:e72ca44217052ce6a9d6191b6a80ccf5ed8a46fbf00b7394f81fa398ac8e0ffc`. Verified reserve images for 1.25.45 and 1.25.44 were retained.
