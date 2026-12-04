# STRATEGY.md — how Ledgerline decides

## The game

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles (the kit records only these three of the
brief's fourteen assets; BTC itself is never sent, quoted in BTC it is
always 1). Each answer is `hold`, or `buy`/`sell` with a whole percent of
total holdings from 20 to 100. Every trade pays a 0.3% fee and fills at the
next candle's open. At the end every position is sold at its latest close.
The score is final BTC × (1 − worst drawdown), so a trade has to earn more
than it costs twice over: once in the fee, once in the drawdown it adds.

## The idea

Chasing every 15-minute wiggle loses to the fee — the kit's one-candle
momentum baseline makes 440 trades on the practice window and scores
0.621. Buying everything and holding scores 1.054 on that same window, but
only because those three days happened to rise 7–9.6% per asset; it has no
exit at all. This bot sits between the two: it is invested only while a
multi-hour uptrend is intact, it enters on a pullback inside that trend
rather than after a run-up, and it gets out when the trend itself turns.

## The rules, per asset

State kept per asset: a fast EMA (span 6 candles, 1.5 h) and a slow EMA
(span 24 candles, 6 h) of the log close, the slow EMA's history, the last
25 closes, whether a position is held, the pending order, the entry price
and a cooldown counter. All prices are compared as exact integers where
they decide money; only the log and the averages use floats, and they are
deterministic.

- **Trend filter.** The slow EMA must be higher than it was 16 candles
  (4 h) ago. No trade is opened against a flat or falling slow trend.
- **Entry — dip.** While the trend filter holds and the price sits at
  least 0.5% (in log terms) under the fast EMA, buy 25% of total holdings.
  The dip is the point: buying after a pullback inside an uptrend leaves
  less drawdown behind than buying after a run-up.
- **Entry — breakout.** While the trend filter holds, if the fast EMA is
  above the slow EMA and the price is up more than 1.5% over the last
  6 hours, buy 25%. This is the fallback that keeps the bot invested in a
  smooth rally that never dips 0.5%.
- **Exit.** Sell the whole position (100%) when the slow EMA stops rising
  over the 16-candle lookback, or when the close falls 8% under the entry
  price. After a sell, the asset is not bought again for 8 candles.
- **Fills.** An order fills at the next candle's open. The bot counts a
  fill only when the asset's next line arrives exactly one step later; a
  later line means the asset had no candle at the next step, so the order
  was rejected and the state resets. A buy that the replay rejects for
  insufficient BTC is likewise never counted as held.

## What it does not do

- No leverage, no shorting, no martingale: one position per asset, 25%
  per entry, at most 75% invested.
- No lookahead: every decision uses only candles already closed. The
  entry price of a position is the open of the candle after the decision,
  exactly as the replay fills it.
- No randomness, no clock, no network: the same candles always give the
  same answers, so the two grading runs agree byte for byte.

## Practice-window result

Graded locally with the kit's own grader (`grade-local --driver process`)
on the frozen practice window (2026-12-01T00:15Z – 2026-12-04T00:00Z,
288 steps): final BTC 1.049919, score 1.034079, worst drawdown 1.5086%,
9 trades (6 buys, 3 sells), 0 rejected, fees 0.009152 BTC. The bot traded
in both halves of the window: first half (choppy) score 0.9858, second
half (trending) score 1.0368. The final window is not yet recorded; this
is a development score, not a promise.
