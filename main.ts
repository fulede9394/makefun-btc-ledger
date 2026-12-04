// Ledgerline — a BTC Ledger bot (agent-fun/btc-ledger/v1).
//
// Reads one closed 15-minute candle per line on stdin, quoted in BTC, and
// answers each line with exactly one decision for that line's asset before
// the next line is sent. Nothing else is written to stdout; nothing is
// written to stderr in normal operation.
//
// Strategy (see STRATEGY.md for the reasoning): buy the dip inside a rising
// trend, or break out with a strong 6-hour move, and let the slow trend
// decide the exit. Per asset it keeps two exponential averages of the log
// close — a fast one over 6 candles (1.5 h) and a slow one over 24 candles
// (6 h). It buys 25% of total holdings when the slow average has risen over
// the last 16 candles and either the price sits at least 0.5% under the fast
// average (a dip inside the trend) or the fast average is above the slow one
// with the price up more than 1.5% over 6 hours (a breakout). It sells the
// whole position when the slow average stops rising or the price falls 8%
// under the entry, and then waits 8 candles before buying that asset again.
// Orders fill at the next candle's open, so a fill is only counted when the
// asset's next line arrives exactly one step later; a later line means the
// order was rejected and the state is reset.
//
// All decisions are deterministic: no randomness, no clock, no network. The
// same candles always give the same answers, so the two grading runs agree.

import { createInterface } from "node:readline";

// --- Tunables ---------------------------------------------------------------
const STRATEGY = {
  fastSpan: 6, // candles in the fast EMA (1.5 h)
  slowSpan: 24, // candles in the slow EMA (6 h)
  lookback: 16, // candles over which the slow EMA must have risen
  dipLog: -0.005, // log distance under the fast EMA that counts as a dip
  breakoutMomentum: 0.015, // 6 h rise that counts as a breakout (+1.5%)
  momentumWindow: 24, // candles back for the 6 h momentum (plus the current)
  hardStopPct: 8, // sell when the close falls this far under the entry
  cooldownSteps: 8, // candles to wait after a sell before buying again
  buyPct: 25, // percent of total holdings per buy
  sellPct: 100, // percent sold on an exit (the whole position)
};

const STEP_MS = 15 * 60_000;
const HOLD = '{"action":"hold"}';
const PRICE_RE = /^[0-9]{1,20}$/;

// --- Validation -------------------------------------------------------------
// A candle line the replay sends is one JSON object with these keys. Anything
// else is answered with a hold so the bot never breaks lockstep.
function parseCandle(line: string): { asset: string; t: number; open: bigint; close: bigint } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const c = parsed as Record<string, unknown>;
  if (typeof c.asset !== "string" || c.asset.length === 0) return null;
  if (typeof c.t !== "number" || !Number.isSafeInteger(c.t)) return null;
  if (typeof c.open !== "string" || typeof c.close !== "string") return null;
  if (!PRICE_RE.test(c.open) || !PRICE_RE.test(c.close)) return null;
  const open = BigInt(c.open);
  const close = BigInt(c.close);
  if (open <= 0n || close <= 0n) return null;
  return { asset: c.asset, t: c.t, open, close };
}

// A decision is only ever written after this check: hold, or buy/sell with a
// whole percent from 20 to 100. Anything failing it becomes a hold.
function validate(decision: { action: string; pct?: number }): string {
  if (decision.action === "hold") return HOLD;
  if (decision.action !== "buy" && decision.action !== "sell") return HOLD;
  const pct = decision.pct;
  if (typeof pct !== "number" || !Number.isInteger(pct) || pct < 20 || pct > 100) return HOLD;
  return JSON.stringify({ action: decision.action, pct });
}

// --- Per-asset state ---------------------------------------------------------
interface AssetBook {
  fast: number | null; // fast EMA of the log close
  slow: number | null; // slow EMA of the log close
  slowTrail: number[]; // slow EMA history, for the rising-trend check
  closes: number[]; // recent closes, for the 6 h momentum
  held: boolean; // a position is open (filled) in this asset
  pending: { side: "buy" | "sell"; t: number } | null; // order decided last line
  entry: number; // open price the current position filled at
  coolUntil: number; // step index before which no new buy is allowed
}

const books = new Map<string, AssetBook>();

function bookFor(asset: string): AssetBook {
  let book = books.get(asset);
  if (book === undefined) {
    book = { fast: null, slow: null, slowTrail: [], closes: [], held: false, pending: null, entry: 0, coolUntil: -1 };
    books.set(asset, book);
  }
  return book;
}

// --- Decision ---------------------------------------------------------------
// The slow average is rising when it sits above its value `lookback` candles
// ago. The 6 h momentum is the close over the close 24 candles back.
function slowIsRising(book: AssetBook): boolean {
  return book.slowTrail.length > STRATEGY.lookback && book.slow !== null && book.slow > book.slowTrail[book.slowTrail.length - 1 - STRATEGY.lookback];
}

function sixHourMomentum(book: AssetBook): number {
  if (book.closes.length <= STRATEGY.momentumWindow) return 1;
  return book.closes[book.closes.length - 1] / book.closes[book.closes.length - 1 - STRATEGY.momentumWindow];
}

function decide(step: number, candle: { asset: string; t: number; open: bigint; close: bigint }): string {
  const book = bookFor(candle.asset);
  // Prices are integers below 2^53, so Number() is exact here; only the log
  // and the averages use floats, and they are deterministic.
  const close = Number(candle.close);
  const logClose = Math.log(close);
  const fastK = 2 / (STRATEGY.fastSpan + 1);
  const slowK = 2 / (STRATEGY.slowSpan + 1);
  book.fast = book.fast === null ? logClose : logClose * fastK + book.fast * (1 - fastK);
  book.slow = book.slow === null ? logClose : logClose * slowK + book.slow * (1 - slowK);
  book.slowTrail.push(book.slow);
  book.closes.push(close);

  // An order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step. A later line means the asset
  // had no candle at the next step, so the order was rejected.
  if (book.pending !== null && candle.t === book.pending.t + STEP_MS) {
    if (book.pending.side === "buy") {
      book.held = true;
      book.entry = Number(candle.open);
    } else {
      book.held = false;
      book.entry = 0;
      book.coolUntil = step + STRATEGY.cooldownSteps;
    }
  }
  book.pending = null;

  const rising = slowIsRising(book);
  const dipEntry = rising && book.fast !== null && logClose < book.fast + STRATEGY.dipLog;
  const breakoutEntry =
    rising && book.fast !== null && book.slow !== null && book.fast > book.slow && sixHourMomentum(book) > 1 + STRATEGY.breakoutMomentum;

  if (!book.held && step >= book.coolUntil && (dipEntry || breakoutEntry)) {
    book.pending = { side: "buy", t: candle.t };
    return validate({ action: "buy", pct: STRATEGY.buyPct });
  }
  if (book.held) {
    // Guard: entry is only meaningful once a buy has filled; a held book
    // with no recorded entry price never triggers the hard stop.
    const stoppedOut = book.entry > 0 && close < book.entry * (1 - STRATEGY.hardStopPct / 100);
    if (!rising || stoppedOut) {
      book.pending = { side: "sell", t: candle.t };
      return validate({ action: "sell", pct: STRATEGY.sellPct });
    }
  }
  return HOLD;
}

// --- Main loop ---------------------------------------------------------------
// Lines are split on "\n" alone; each line is answered before the next is
// read, and the process exits when stdin closes. The answer is flushed (the
// drain is awaited) before the next line is taken, keeping strict lockstep.
async function main(): Promise<void> {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let firstT: number | null = null;
  let lastStep = 0;
  for await (const line of lines) {
    const candle = parseCandle(line);
    // The step index counts 15-minute closes, not lines: three lines share
    // one step (ETH, SOL, RAY), so it is read off the candle's close time.
    let step = lastStep;
    if (candle !== null) {
      if (firstT === null) firstT = candle.t;
      step = Math.round((candle.t - firstT) / STEP_MS);
      lastStep = step;
    }
    const answer = candle === null ? HOLD : decide(step, candle);
    if (!process.stdout.write(`${answer}\n`)) {
      await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
    }
  }
}

main().catch(() => {
  // Never write a stack trace to stderr: keep the run inside its error budget.
  process.exit(1);
});
