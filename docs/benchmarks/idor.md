# Missing-authorization (IDOR) rules on Juice Shop and WebGoat (W22-05)

Measured 2026-12-02 in the cloud build container with the local engine
(semgrep 1.187.0 OSS, `--disable-version-check`) and
`packages/security/rulepacks/semgrep/bpm-baseline.idor.v1.yaml` as of the commit
that adds this file. The scan image runs Opengrep 1.27.1 with `--taint-intrafile`,
which follows a value through helpers in the same file as well; the Mac gate run
decides what ships. Every hit below was read by hand.

| Source | Commit | Files scanned (both) | Hits | Real | False |
|---|---|---|---|---|---|
| juice-shop/juice-shop | bbcf2697 (2026-11-28) | 864 | 5 | 4 | 1 |
| WebGoat/WebGoat | c14c55f4 (2026-12-02) | (same run) | 0 | 0 | 0 |

## Every hit

| File:line | Rule | Verdict | Why |
|---|---|---|---|
| routes/basket.ts:19 | bpm-idor-express | real | `BasketModel.findOne({ where: { id } })` with `id = req.params.id`; the signed-in user is read only to score the challenge, never to scope the lookup. This is Juice Shop's "view another user's basket" challenge. |
| routes/basketItems.ts:68 | bpm-idor-express | real | `BasketItemModel.findOne({ where: { id: req.params.id } })` before an update, no owner check (the basket-manipulation challenge). |
| routes/order.ts:35 | bpm-idor-express | real | `placeOrder` loads any basket by `req.params.id` and checks it out. |
| routes/order.ts:51 | bpm-idor-express | real (same handler) | The same handler then deletes that basket's items by the same id. |
| routes/delivery.ts:34 | bpm-idor-express | false | Delivery methods are shared reference data, not anyone's record. |

## Fixed before this run

The first run had 10 Juice Shop hits. Five were lookups already scoped to the
caller through an owner key (`{ id: req.params.id, UserId: req.body.UserId }`,
where `appendUserId()` copies the id from the token; and the passkey delete,
scoped by `UserId: data.data.id`). The Express rule now leaves out a lookup that
names an owner key (`UserId`, `userId`, `ownerId`, `owner`, `accountId`,
`tenantId`), with a clean fixture for it.

## Misses we know of

- WebGoat's IDOR lesson (`IDORViewOtherProfile`, `IDOREditOtherProfile`) loads a
  profile through a domain constructor (`new UserProfile(userId)`), not a
  repository finder, so `bpm-idor-spring` does not see it. The authorization
  checklist (slice 2) reads those handlers with the route facts; its numbers
  belong to the staged AI run (W22-10).
- Juice Shop's admin-only routes guarded in `server.ts` (`app.use(...,
  security.isAuthorized())`) are seen as guarded only when the guard is inline;
  that never produced a hit here because the handlers live in `routes/*.ts`.

## How to repeat

```
git clone --depth 1 https://github.com/juice-shop/juice-shop.git
git clone --depth 1 https://github.com/WebGoat/WebGoat.git
semgrep --disable-version-check --metrics off \
  --config packages/security/rulepacks/semgrep/bpm-baseline.idor.v1.yaml juice-shop WebGoat
```
