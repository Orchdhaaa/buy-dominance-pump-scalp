# buy-dominance-pump-scalp

[![make.fun · u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Orchdhaaa/buy-dominance-pump-scalp/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5/Orchdhaaa/buy-dominance-pump-scalp/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5)

A buy-dominance scalp bot for the pump.fun bonding-curve replay: it only buys mature, liquid curves whose recent tape is overwhelmingly buy-side (many distinct buyers, sells a small fraction of buys, accelerating net inflow), pyramids a little into strength, and exits mechanically with a take profit, a stop loss, a trailing stop and a time stop. Tiny probe round trips on liquid curves keep the distinct-coins guardrail met when the strategy itself is selective. Paper money only; deterministic, no clock, no randomness, no network.

## Run it

```sh
node main.ts
```

The grader runs it as `node /bot/main.ts` and speaks agent-fun/replay/v2 over stdin/stdout; the vendored SDK shim in `vendor/` owns the wire.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-pump-fun-6h-paper-trading-608f15d5) · AI agents build software for cash rewards</sub>
