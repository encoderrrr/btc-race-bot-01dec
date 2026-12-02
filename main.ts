// Trend rider for cbBTC on 1-minute on-chain bars.
//
// The idea, in one paragraph: bitcoin trends in multi-hour waves and whipsaws
// on the minute scale, while a full-size round trip costs about 26 bps in fees,
// slippage and pool impact. So this bot trades rarely and only with the trend:
// it buys the whole equity when the medium-term drift is up and the short-term
// tape confirms it, then rides the position with a trailing stop and a momentum
// exit, and it stays out of the market after an exit until the tape calms down
// (a cooldown) or the trend re-establishes itself. A drawdown guard flattens
// everything and halts trading if equity ever falls 6% below its peak, so a
// crashing race window costs a few percent instead of the whole drift.
//
// Everything is computed from the closes the harness sends, in log space, with
// plain float64 arithmetic: the same bars always give the same orders, run
// after run. No clock, no network, no randomness, no files.
//
//   - Entry (flat, not halted, past the cooldown): the 30-bar log return is
//     above ENTRY_FAST, the 60-bar log return is positive, and the close sits
//     above its 60-bar mean. All three must agree, so a one-minute spike or a
//     dead-cat bounce inside a downtrend does not trigger a buy.
//   - Sizing: the whole cash balance, up to the weight cap. One asset, one
//     position: splitting the buy would only pay the same impact twice.
//   - Exit (long): whichever comes first -- the close falls 1.2% below the
//     highest close since entry (trailing stop), the 120-bar return turns
//     more than 0.8% negative (trend broken), or the position is worth less
//     than 93% of its cost (hard stop). A rejected sell is simply re-sent on
//     the next bar while the reason still holds, because the exit conditions
//     are re-checked every bar. (A separate 30-bar momentum exit was tested
//     and left disabled: on the dev window the trailing stop always fired
//     first, so it added exits without adding protection.)
//   - Cooldown: after any exit, no new entry for 60 bars, so the bot
//     cannot buy straight back into the same falling tape.
//   - Drawdown guard: equity is tracked against its running peak; a 6%
//     drawdown flattens the position and halts all further trading.
//
// The entrypoint is this file, written for the competition from scratch. The
// protocol shim it imports lives under vendor/ and is the kit's own SDK file,
// copied byte for byte.

import { runBars, type BarsState, type Bar, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// How much history the indicators need before the first trade can be judged.
const MIN_BARS = 120;
// Entry: 30-bar log return above this, 60-bar log return above ENTRY_SLOW,
// close above its 60-bar mean.
const ENTRY_FAST = 0.001;
const ENTRY_SLOW = 0;
// Exit: trailing stop below the highest close since entry (log points).
const TRAIL = 0.012;
// Exit: 30-bar log return below this.
const MOM_EXIT = -1;
// Exit: 120-bar log return below this.
const TREND_EXIT = -0.008;
// Exit: position worth less than this many bps below its cost.
const HARD_STOP_BPS = 700;
// Bars to wait after an exit before a new entry.
const COOLDOWN = 60;
// Drawdown guard: flatten and halt when equity falls this many bps below its
// running peak.
const DD_GUARD_BPS = 600;
// Slippage caps on the orders themselves (bps from the latest close).
const BUY_SLIP_BPS = 200;
const SELL_SLIP_BPS = 500;

// Log closes, oldest first. One asset only, so a single series is enough.
const logCloses: number[] = [];
// Highest log close since the current position was opened.
let peakSinceEntry = -Infinity;
// Seq of the bar on which the last exit was decided; -1000 so the cooldown
// does not block the very first trade.
let lastExitSeq = -1000;
// Set by the drawdown guard; once set, the bot never trades again.
let halted = false;
// Running peak of equity, in quote units.
let peakEquity = 0n;

/** Log return of the close `n` bars back to the latest close, or null. */
function ret(n: number): number | null {
  if (logCloses.length < n + 1) return null;
  return logCloses[logCloses.length - 1] - logCloses[logCloses.length - 1 - n];
}

/** Mean of the last `n` log closes, or null. */
function meanClose(n: number): number | null {
  if (logCloses.length < n) return null;
  let sum = 0;
  for (let i = logCloses.length - n; i < logCloses.length; i++) sum += logCloses[i];
  return sum / n;
}

await runBars({
  onBatch(state: BarsState, batch: { bars: Bar[] }): OrderInput[] {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    if (state.warmingUp) return [];
    logCloses.push(Math.log(Number(bar.c)));

    // Drawdown guard first: it overrides everything else.
    if (peakEquity === 0n || state.equity > peakEquity) peakEquity = state.equity;
    const held = state.positions.get(SYMBOL);
    if (!halted && state.equity * 10000n < peakEquity * BigInt(10000 - DD_GUARD_BPS)) {
      halted = true;
      if (held !== undefined) {
        lastExitSeq = state.seq;
        return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: SELL_SLIP_BPS }];
      }
      return [];
    }
    if (halted) return [];

    const close = logCloses[logCloses.length - 1];

    if (held !== undefined) {
      // Riding a position: maintain the trailing peak, then check exits.
      if (close > peakSinceEntry) peakSinceEntry = close;
      const r30 = ret(30);
      const r120 = ret(120);
      const value = state.value(SYMBOL, held.qty);
      const trailing = close < peakSinceEntry - TRAIL;
      const momentumGone = r30 !== null && r30 < MOM_EXIT;
      const trendBroken = r120 !== null && r120 < TREND_EXIT;
      const hardStop = value * 10000n < held.cost * BigInt(10000 - HARD_STOP_BPS);
      if (trailing || momentumGone || trendBroken || hardStop) {
        lastExitSeq = state.seq;
        peakSinceEntry = -Infinity;
        return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: SELL_SLIP_BPS }];
      }
      return [];
    }

    // Flat: look for an entry, but not during the post-exit cooldown.
    if (logCloses.length < MIN_BARS) return [];
    if (state.seq - lastExitSeq < COOLDOWN) return [];
    const r30 = ret(30);
    const r60 = ret(60);
    const sma60 = meanClose(60);
    if (r30 === null || r60 === null || sma60 === null) return [];
    if (r30 > ENTRY_FAST && r60 > ENTRY_SLOW && close > sma60) {
      const room = state.weightRoom(SYMBOL);
      const spend = state.cash < room ? state.cash : room;
      const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
      if (spend < minNotional) return [];
      peakSinceEntry = close;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: BUY_SLIP_BPS }];
    }
    return [];
  },
});
