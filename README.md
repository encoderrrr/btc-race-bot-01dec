# trend-rider

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/encoderrrr/btc-race-bot-01dec/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/encoderrrr/btc-race-bot-01dec/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A trend-riding BTC trading bot entered in make.fun's "Race a BTC trading bot live for 24 hours" competition. It trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute on-chain bars, starting with 1,000 USDC of paper money.

## Strategy

Bitcoin trends in multi-hour waves and whipsaws on the minute scale, while a full-size round trip costs about 26 bps in fees, slippage and pool impact. So the bot trades rarely and only with the trend: it buys the whole equity when the medium-term drift is up and the short-term tape confirms it, then rides the position with a trailing stop, and stays out after an exit until the tape calms down.

- **Entry:** the 30-bar log return is above +0.10%, the 60-bar log return is positive, and the close sits above its 60-bar mean. All three must agree, so a one-minute spike or a bounce inside a downtrend does not trigger a buy. It buys with its full cash balance.
- **Exit:** whichever comes first — the close falls 1.2% below the highest close since entry (trailing stop), the 120-bar log return turns more than 0.8% negative (trend broken), or the position is worth less than 93% of its cost (hard stop).
- **Cooldown:** 60 bars after any exit before a new entry, so the bot cannot buy straight back into the same falling tape.
- **Drawdown guard:** if equity ever falls 6% below its running peak, the bot flattens and halts trading for the rest of the window, so a crashing day costs a few percent instead of the whole drift.

## Dev-window result

Graded locally on the published dev window with the kit's own grader (`grade-local --driver process`):

| | |
| --- | --- |
| Net PnL | **+$31.23** |
| Trades | 4 |
| Max drawdown | 2.16% |
| Fees | $1.65 |
| Net PnL at 2x fees | +$29.58 |

For comparison on the same window: buy-and-hold +$25.26, momentum +$29.67, ema-cross −$107.37, rsi-bollinger −$14.90, adx-momentum −$40.00, hold-cash $0.00. Two local runs produce byte-identical action logs (deterministic).

## Run it

```sh
node main.ts
```

The bot speaks `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin/stdout): one `hello`, then one batch per minute, one reply per batch. Node 22, standard library only; the protocol shim is vendored unchanged under `vendor/`.

## Files

- `main.ts` — the bot (entrypoint, written for this competition)
- `vendor/makefun-bars.ts` — the kit's protocol SDK shim, byte-identical copy
- `LICENSE` — MIT
- `.makefun/owner.json` — claim file naming the payout wallet
