# BTC Ledger: Trade 14 Assets, Keep the Most BTC

[![make.fun bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/fulede9394/makefun-btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/fulede9394/makefun-btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the [make.fun bounty](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4): a trading bot that starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, paying a 0.3% fee per trade, scored on final BTC × (1 − worst drawdown).

## The bot

`main.ts` (Node 22, stdlib only) reads one candle per line on stdin and answers each with exactly one decision before the next line is sent. See [STRATEGY.md](STRATEGY.md) for how it decides.

## Strategy in one paragraph

Buy the dip inside a rising trend, or break out with a strong move — and let the slow trend decide the exit. Per asset it tracks a fast EMA (6 candles, 1.5 h) and a slow EMA (24 candles, 6 h) of the log close. It buys 25% of total holdings when the slow EMA has risen over the last 16 candles and either the price sits at least 0.5% under the fast EMA or the price is up more than 1.5% over 6 hours with the fast EMA above the slow one. It sells the whole position when the slow EMA stops rising or the price falls 8% under its entry, then waits 8 candles before buying that asset again.

## Practice-window result (honest)

Graded locally with the kit's own grader on the frozen practice window (2026-12-01T00:15Z – 2026-12-04T00:00Z, 288 steps):

| Metric | Value |
|---|---|
| Final BTC | 1.049919 |
| Score (final × (1 − drawdown)) | 1.034079 |
| Worst drawdown | 1.5086% |
| Trades | 9 (6 buys, 3 sells; 0 rejected) |
| Fees paid | 0.009152 BTC |

For reference on the same window: a hold-only bot scores exactly 1.000000 (but takes no prize, having made no trade), the kit's one-candle momentum baseline scores 0.620892 with 440 trades, and a naive buy-and-hold of 33% in each asset scores 1.054376 — the practice window was a smooth 3-day uptrend (+7–9.6% per asset vs BTC), which flatters buy-and-hold. This bot gives up some of that uptrend gain in exchange for an exit: in the first, choppier half of the window it lost only ~1.4% (score 0.9858), while in the trending second half it scored 1.0368. The final window (2026-12-11 – 2026-12-14) is a different 3 days and is not yet recorded; the result above is a development score only.

## How it runs

```sh
node main.ts
```

Reads NDJSON candles on stdin, writes one NDJSON decision per line on stdout, exits at end of input. Deterministic: two runs on the same candles give byte-identical answers.
