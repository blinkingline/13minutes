// The computer opponent: a one-move lookahead. It sees only what a player sees (the state is redacted for it), tries its legal options
// and plays the one that leaves the board best for it.
import { Action, Picks, Placement, Rand, RuleError, actors, apply, canTarget, cardData, defconCounts, eventPossible, playDirect, prestige, previewPlace, redactFor } from "./engine";
import { Card, Defcon, Side, State, Zone, otherSide } from "./engine/types";

/** How good the table looks for `me` (higher is better). The hidden Cuba card counts at its value of 2, since it will be revealed. */
export function evaluate(s: State, me: Side): number {
  const you = otherSide(me);
  const p = prestige(s, true);
  let v = (p[me] - p[you]) * 10;
  // a battleground I lead only by the sphere tie-break is fragile: count cube margins a little
  for (const bg of s.bgs) { const d = bg.cubes[me] - bg.cubes[you]; v += Math.max(-3, Math.min(3, d)) * 0.4; }
  // cubes in the supply are worth keeping (the player with more at the end scores 1)
  v += (s.pool[me] - s.pool[you]) * 0.6;
  // nuclear war: three symbols of a colour in your own sphere lose you the game. The card still in hand at the end joins your sphere,
  // so each card I hold counts as a chance of another symbol of its colour.
  const held: Record<Defcon, number> = { orange: 0, green: 0, purple: 0 };
  for (const id of s.hands[me]) { const cd = cardData(id); if (cd) held[cd.defcon] += 0.5; }
  const risk = (side: Side) => {
    const c = defconCounts(s, side); let r = 0;
    for (const k of Object.keys(c) as Defcon[]) {
      const n = c[k] + (side === me ? held[k] : 0);
      r += c[k] >= 3 ? 1000 : n >= 2.5 ? 30 : n >= 2 ? 12 : n >= 1.5 ? 3 : 0;
    }
    return r;
  };
  const mine = risk(me), theirs = risk(you);
  if (!(mine >= 1000 && theirs >= 1000)) v += -mine + (theirs >= 1000 ? 1000 : theirs * 0.3);
  return v;
}

const tryApply = (s: State, side: Side, a: Action): State | null => { try { return apply(s, side, a, () => 0.5); } catch (e) { if (e instanceof RuleError) return null; throw e; } };

/** Greedy search for good Event picks (null if none is legal). `after` scores a state; the table already has the card on it. */
function bestEvent(s: State, side: Side, cd: Card, score: (st: State) => number, run: (picks: Picks) => State | null): { picks: Picks; value: number } | null {
  const candidates: Picks[] = [];
  const prm = cd.eventParam;
  const idx = s.bgs.map((_, i) => i);
  switch (cd.eventType) {
    case "spread_cubes": case "place_no_push_toward_self": case "place_on_empty_self": case "place_on_opponent_held": case "place_on_self_held": {
      // grow a placement one target at a time, keeping the best partial plan
      let plan: Placement[] = []; let bestV = -Infinity; let bestPlan: Placement[] | null = null;
      const maxT = prm.maxTargets ?? 1;
      for (let step = 0; step < Math.min(maxT, 8); step++) {
        let stepBest: { pl: Placement[]; v: number } | null = null;
        const spent = plan.reduce((t, p) => t + p.n, 0);
        for (const i of idx) {
          if (plan.some((p) => p.bg === i) || !canTarget(s, side, cd, i)) continue;
          for (let n = 1; n <= Math.min((prm.maxCubes ?? 1) - spent, s.pool[side]); n++) {
            const pl = [...plan, { bg: i, n }]; const st = run({ place: pl });
            if (!st) continue; const v = score(st);
            if (!stepBest || v > stepBest.v) stepBest = { pl, v };
          }
        }
        if (!stepBest) break;
        if (stepBest.v > bestV || !bestPlan) { bestV = stepBest.v; bestPlan = stepBest.pl; }
        plan = stepBest.pl;
      }
      if (bestPlan) candidates.push({ place: bestPlan });
      break;
    }
    case "place_and_move_toward": for (const i of idx) candidates.push({ bg: i }); break;
    case "move_between_own_and_neutral": {
      const ok = idx.filter((i) => canTarget(s, side, cd, i));
      for (const i of ok) { candidates.push({ bgs: [i] }); for (const j of ok) if (j > i) candidates.push({ bgs: [i, j] }); }
      break;
    }
    case "redistribute_own_cubes": {
      for (const f of idx) {
        if (!canTarget(s, side, cd, f, "from")) continue;
        for (let n = 1; n <= Math.min(prm.maxCubes ?? 1, s.bgs[f].cubes[side]); n++)
          for (const t of idx) if (t !== f && canTarget(s, side, cd, t, "to")) candidates.push({ from: [{ bg: f, n }], to: [{ bg: t, n }] });
      }
      break;
    }
    case "move_bg_with_ussr_cubes":
      for (const i of idx) if (canTarget(s, side, cd, i)) for (const z of ["US", "USSR", "neutral"] as Zone[]) candidates.push({ bg: i, zone: z });
      break;
    case "swap_battleground": for (const i of idx) candidates.push({ bg: i }); break;
  }
  let best: { picks: Picks; value: number } | null = null;
  for (const picks of candidates) {
    const st = run(picks); if (!st) continue;
    const value = score(st);
    if (!best || value > best.value) best = { picks, value };
  }
  return best;
}

function bestCommand(s: State, side: Side, max: number, run: (bg: number, n: number) => State | null, score: (st: State) => number): { bg: number; n: number; value: number } | null {
  let best: { bg: number; n: number; value: number } | null = null;
  const lo = Math.min(1, s.pool[side]), hi = Math.min(max, s.pool[side]);
  for (let i = 0; i < s.bgs.length; i++) for (let n = lo; n <= hi; n++) {
    const st = run(i, n); if (!st) continue;
    const value = score(st);
    if (!best || value > best.value) best = { bg: i, n, value };
  }
  return best;
}

/** The computer's bid: usually small, since cubes are also what wins battlegrounds. */
export function chooseBid(s: State, side: Side, rand: Rand): number {
  return Math.floor(rand() * Math.min(4, s.pool[side] + 1));
}

/** Choose one action for `side` (which must be allowed to act). */
export function chooseAction(full: State, side: Side, rand: Rand = Math.random): Action {
  if (!actors(full).includes(side)) throw new Error("not the computer's move");
  const s = redactFor(full, side); const you = otherSide(side);
  const score = (st: State) => evaluate(st, side);
  switch (s.stage) {
    case "bid": return { t: "bid", n: chooseBid(s, side, rand) };
    case "react": {
      const cd = cardData(s.play!.card)!;
      const base = score(s);
      const ev = eventPossible(s, side, cd) ? bestEvent(s, side, cd, score, (picks) => tryApply(s, side, { t: "react", use: true, picks })) : null;
      return ev && ev.value > base + 0.5 ? { t: "react", use: true, picks: ev.picks } : { t: "react", use: false };
    }
    case "command": {
      const cd = cardData(s.play!.card)!;
      const c = bestCommand(s, side, cd.commandMax, (bg, n) => tryApply(s, side, { t: "command", bg, n }), score);
      return c ? { t: "command", bg: c.bg, n: c.n } : { t: "command", bg: 0, n: 0 };
    }
    case "choose": {
      type Option = { a: Action; value: number };
      let best: Option | null = null;
      const consider = (a: Action, value: number) => { if (!best || value > best.value) best = { a, value }; };
      for (const card of s.hands[side]) {
        const cd = cardData(card); if (!cd) continue;
        for (const zone of [side, "neutral"] as Zone[]) {
          // zone preference: the sphere is where DEFCON risk lives, so neutral is judged by the evaluation like everything else
          if (cd.side === you) {
            // the opponent may react to this; judge the Command assuming they do not
            const cm = bestCommand(s, side, cd.commandMax, (bg, n) => { try { return playDirect(s, side, card, zone, bg, n); } catch { return null; } }, score);
            if (cm) consider({ t: "play", card, zone, mode: "command" }, cm.value - 0.8); // a small penalty: they get to use the Event first
          } else {
            const cm = bestCommand(s, side, cd.commandMax, (bg, n) => tryApply(s, side, { t: "play", card, zone, mode: "command", bg, n }), score);
            if (cm) consider({ t: "play", card, zone, mode: "command", bg: cm.bg, n: cm.n }, cm.value);
            const withCard = previewForEvent(s, side, card, zone);
            if (withCard && eventPossible(withCard, side, cd)) {
              const ev = bestEvent(withCard, side, cd, score, (picks) => tryApply(s, side, { t: "play", card, zone, mode: "event", picks }));
              if (ev) consider({ t: "play", card, zone, mode: "event", picks: ev.picks }, ev.value);
            }
          }
        }
      }
      if (!best) return { t: "play", card: s.hands[side][0], zone: side, mode: "command", bg: 0, n: 0 };
      return (best as Option).a;
    }
    default: throw new Error("nothing to do");
  }
}

// The table after placing `card` (event targets are indexes on that table); null if the placement is illegal.
function previewForEvent(s: State, side: Side, card: string, zone: Zone): State | null { try { return previewPlace(s, side, card, zone); } catch { return null; } }
