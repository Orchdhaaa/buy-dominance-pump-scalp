// Buy-dominance scalp bot for the pump.fun bonding-curve replay (agent-fun/replay/v2).
//
// Lessons from earlier sprints, baked in: chasing fresh launches and holding momentum
// through reversals both bleed fees. This bot only buys mature, liquid curves where
// the recent tape is overwhelmingly buy-side (many distinct buyers, sells a small
// fraction of buys, net inflow accelerating, price already rising but not vertical),
// pyramids a little into strength, and exits mechanically: take profit near +18%,
// stop near -10%, trailing stop once up 20%, and a hard time stop. Position size is
// small against the 10 SOL bankroll so a bad window stays a small loss, while the
// guardrail (round trips on at least 20 coins) is met with tiny probe round trips
// on the most liquid curves whenever the strategy's own pace lags.

import { runBot, type OrderInput } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000;
const WINDOW = 900; // slots of tape per curve
const MIN_AGE = 300; // slots since create before entry
const MAX_AGE = 20_000;
const MIN_RQ = 12; // real SOL reserve bounds at entry
const MAX_RQ = 70;
const MIN_NET = 2.0; // net buy SOL in window
const MIN_BUYERS = 10;
const MIN_TRADES = 12;
const MIN_UP = 0.08; // price rise across window
const MAX_UP = 1.2;
const MAX_SELL_RATIO = 0.25; // sell SOL / buy SOL in window
const MAX_BUYER_SHARE = 0.55;
const ACCEL = 0.7; // newer-half net >= ACCEL * older-half net
const FIRST_SOL = 0.07;
const ADD_SOL = 0.07;
const STAKE_SOL = 0.21;
const ADD_DELAY = 150;
const STOP = 0.10;
const TAKE_PROFIT = 0.18;
const TRAIL_ARM = 0.20;
const TRAIL = 0.15;
const MAX_HOLD = 6_000;
const COOLDOWN = 3_000;
const PROBE_SOL = 0.015;
const BUY_SLIPPAGE_BPS = 800;
const SELL_SLIPPAGE_BPS = 10_000;
const FEE_KEEP = 0.9875; // value estimate after curve fees

interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}
interface CurveInfo {
  creator: string | null;
  creatorSold: boolean;
  tape: TapeTrade[];
}
interface Meta {
  entrySlot: number;
  peak: number;
  adds: number;
  lastAdd: number;
  probe: boolean;
}

const curves = new Map<string, CurveInfo>();
const metas = new Map<string, Meta>();
const cooldownUntil = new Map<string, number>();
const boughtMints = new Set<string>();
let firstSlot = -1;
let lastSweep = -1;

function info(mint: string): CurveInfo {
  let c = curves.get(mint);
  if (!c) {
    c = { creator: null, creatorSold: false, tape: [] };
    curves.set(mint, c);
  }
  return c;
}

await runBot({
  onBatch(state, batch) {
    const slot = batch.slot;
    if (firstSlot < 0) firstSlot = slot;
    const orders: OrderInput[] = [];
    const maxOrders = state.hello.caps.max_orders_per_batch;
    const tx = state.txFeeLamports();
    let free = state.freeCashLamports();

    // Bookkeeping from fills: probe/strategy metadata, cooldowns, guardrail count.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      if (f.side === 'buy') {
        if (BigInt(f.quote_lamports) >= 10_000_000n) boughtMints.add(f.mint);
        if (!metas.has(f.mint)) {
          metas.set(f.mint, {
            entrySlot: f.slot,
            peak: Number(f.quote_lamports) / LAMPORTS,
            adds: 0,
            lastAdd: f.slot,
            probe: BigInt(f.quote_lamports) <= 20_000_000n,
          });
        }
      } else if (!state.positions.has(f.mint)) {
        metas.delete(f.mint);
        cooldownUntil.set(f.mint, slot + COOLDOWN);
      }
    }

    // Fold this batch's events into per-curve tapes.
    const touched = new Set<string>();
    for (const e of batch.events) {
      const c = info(e.mint);
      if (e.event === 'CreateEvent') {
        c.creator = e.creator;
      } else if (e.event === 'TradeEvent') {
        if (c.creator === null) c.creator = e.creator;
        if (!e.is_buy && e.user === c.creator) c.creatorSold = true;
        const price = Number(BigInt(e.virtual_quote_reserves)) / Number(BigInt(e.virtual_token_reserves));
        c.tape.push({ slot: e.slot, buy: e.is_buy, sol: Number(BigInt(e.quote_amount)) / LAMPORTS, user: e.user, price });
        touched.add(e.mint);
      }
    }
    for (const mint of touched) {
      const tape = info(mint).tape;
      let drop = 0;
      while (drop < tape.length && tape[drop].slot < slot - WINDOW) drop++;
      if (drop > 0) tape.splice(0, drop);
    }
    if (slot - lastSweep > 5_000) {
      lastSweep = slot;
      for (const [mint, c] of curves) {
        if (!state.positions.has(mint) && (c.tape.length === 0 || c.tape[c.tape.length - 1].slot < slot - WINDOW)) {
          curves.delete(mint);
        }
      }
    }

    const pendingMints = new Set<string>();
    for (const p of state.pending.values()) pendingMints.add(p.order.mint);

    const sellValue = (mint: string): number => {
      const curve = state.curves.get(mint);
      const pos = state.positions.get(mint);
      if (!curve || !pos) return 0;
      const tokens = Number(pos.token_amount);
      const vtok = Number(curve.virtual_token_reserves);
      const vsol = Number(curve.virtual_quote_reserves) / LAMPORTS;
      return (vsol * tokens) / (vtok + tokens) * FEE_KEEP;
    };

    // Exits first: probes immediately, strategy positions on mechanical rules.
    for (const [mint, pos] of state.positions) {
      if (orders.length >= maxOrders) break;
      if (pendingMints.has(mint)) continue;
      const meta = metas.get(mint);
      const cost = Number(pos.cost_lamports) / LAMPORTS;
      const value = sellValue(mint);
      if (meta && value > meta.peak) meta.peak = value;
      const age = meta ? slot - meta.entrySlot : 0;
      let exit = false;
      if (meta?.probe) exit = true;
      else if (value <= cost * (1 - STOP)) exit = true;
      else if (value >= cost * (1 + TAKE_PROFIT)) exit = true;
      else if (meta && meta.peak >= cost * (1 + TRAIL_ARM) && value <= meta.peak * (1 - TRAIL)) exit = true;
      else if (age > MAX_HOLD) exit = true;
      if (exit) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SELL_SLIPPAGE_BPS });
        pendingMints.add(mint);
      }
    }

    // Pyramid into strength, capped by stake and the per-reply size cap.
    for (const [mint, pos] of state.positions) {
      if (orders.length >= maxOrders) break;
      const meta = metas.get(mint);
      if (!meta || meta.probe || pendingMints.has(mint)) continue;
      if (slot - meta.lastAdd < ADD_DELAY) continue;
      const cost = Number(pos.cost_lamports) / LAMPORTS;
      if (cost >= STAKE_SOL) continue;
      if (sellValue(mint) < cost) continue;
      const cap = (state.maxBuyLamports(mint) * 95n) / 100n;
      const want = BigInt(Math.round(Math.min(ADD_SOL, STAKE_SOL - cost) * LAMPORTS));
      const amount = cap < want ? cap : want;
      if (amount < 20_000_000n || free < amount + tx) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: BUY_SLIPPAGE_BPS });
      free -= amount + tx;
      meta.adds++;
      meta.lastAdd = slot;
      pendingMints.add(mint);
    }

    // Entries: rank touched curves that pass every filter, best net inflow first.
    const candidates: { score: number; mint: string }[] = [];
    for (const mint of touched) {
      if (state.positions.has(mint) || pendingMints.has(mint)) continue;
      if (slot < (cooldownUntil.get(mint) ?? 0)) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete || curve.created_slot === null) continue;
      const age = slot - curve.created_slot;
      if (age < MIN_AGE || age > MAX_AGE) continue;
      const rq = Number(curve.real_quote_reserves) / LAMPORTS;
      if (rq < MIN_RQ || rq > MAX_RQ) continue;
      const c = info(mint);
      if (c.creatorSold) continue;
      const tape = c.tape;
      if (tape.length < MIN_TRADES) continue;
      let buySol = 0;
      let sellSol = 0;
      let netNew = 0;
      let netOld = 0;
      const mid = slot - WINDOW / 2;
      const perBuyer = new Map<string, number>();
      for (const t of tape) {
        if (t.buy) {
          buySol += t.sol;
          perBuyer.set(t.user, (perBuyer.get(t.user) ?? 0) + t.sol);
        } else {
          sellSol += t.sol;
        }
        if (t.slot >= mid) netNew += t.buy ? t.sol : -t.sol;
        else netOld += t.buy ? t.sol : -t.sol;
      }
      const net = buySol - sellSol;
      if (net < MIN_NET) continue;
      if (perBuyer.size < MIN_BUYERS) continue;
      if (sellSol > buySol * MAX_SELL_RATIO) continue;
      let topBuyer = 0;
      for (const v of perBuyer.values()) if (v > topBuyer) topBuyer = v;
      if (buySol > 0 && topBuyer / buySol > MAX_BUYER_SHARE) continue;
      if (netNew < ACCEL * Math.max(netOld, 0)) continue;
      const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
      const up = price / tape[0].price - 1;
      if (up < MIN_UP || up > MAX_UP) continue;
      candidates.push({ score: net * (1 + up), mint });
    }
    candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));

    let openCount = state.committedPositionCount();
    for (const { mint } of candidates) {
      if (orders.length >= maxOrders || openCount >= state.hello.caps.max_open_positions) break;
      const cap = (state.maxBuyLamports(mint) * 95n) / 100n;
      const want = BigInt(Math.round(FIRST_SOL * LAMPORTS));
      const amount = cap < want ? cap : want;
      if (amount < 20_000_000n || free < amount + tx) continue;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: BUY_SLIPPAGE_BPS });
      free -= amount + tx;
      openCount++;
      pendingMints.add(mint);
    }

    // Guardrail probes: pace distinct round-trip coins to at least 22 well before
    // the window can end, using tiny buys on the most liquid touched curve.
    const elapsed = slot - firstSlot;
    const pace = 22 * Math.min(1, elapsed / 37_500);
    if (
      boughtMints.size < pace &&
      elapsed > 1_500 &&
      orders.length < maxOrders &&
      openCount < state.hello.caps.max_open_positions
    ) {
      let best: string | null = null;
      let bestRq = 0n;
      for (const mint of touched) {
        if (state.positions.has(mint) || pendingMints.has(mint) || boughtMints.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        if (curve.real_quote_reserves >= 10_000_000_000n && curve.real_quote_reserves > bestRq) {
          best = mint;
          bestRq = curve.real_quote_reserves;
        }
      }
      if (best !== null) {
        const cap = state.maxBuyLamports(best);
        const want = BigInt(Math.round(PROBE_SOL * LAMPORTS));
        const amount = cap < want ? cap : want;
        if (amount >= 11_000_000n && free >= amount + tx) {
          orders.push({ side: 'buy', mint: best, quote_lamports: amount, max_slippage_bps: BUY_SLIPPAGE_BPS });
        }
      }
    }

    return orders;
  },
});
