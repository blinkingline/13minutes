// The 13 Minutes rules as a pure state machine. The same code runs in the browser (against the computer), on the server (invite-link games) and in the AI.
import { cardData } from "./cards";
import { BG, Card, Defcon, Result, SIDES, Side, State, TOTAL_CUBES, Zone, otherSide } from "./types";

export class RuleError extends Error {}
export type Rand = () => number;
const bad = (msg: string): never => { throw new RuleError(msg); };

// ---------------------------------------------------------------- actions

export interface Placement { bg: number; n: number }
/** What a player chose for an Event (which fields apply depends on the card). */
export interface Picks { place?: Placement[]; bg?: number; bgs?: number[]; from?: Placement[]; to?: Placement[]; zone?: Zone }
export type Action =
  | { t: "bid"; n: number }
  /** Play a card face-up as a new battleground. With your own or a UN card, say what to do with it right away (Command: bg + n; Event: picks). Playing the opponent's card for Command is two steps: they may react first, then you send "command". */
  | { t: "play"; card: string; zone: Zone; mode: "command"; bg?: number; n?: number }
  | { t: "play"; card: string; zone: Zone; mode: "event"; picks: Picks }
  | { t: "react"; use: boolean; picks?: Picks }
  | { t: "command"; bg: number; n: number };

const isInt = (x: unknown, lo: number, hi: number): x is number => typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;
const isZone = (x: unknown): x is Zone => x === "US" || x === "USSR" || x === "neutral";
function cleanPlacements(x: unknown): Placement[] | undefined | null {
  if (x === undefined) return undefined;
  if (!Array.isArray(x) || x.length > 14) return null;
  const out: Placement[] = [];
  for (const p of x) { if (!p || typeof p !== "object" || !isInt(p.bg, 0, 20) || !isInt(p.n, 0, 13)) return null; out.push({ bg: p.bg, n: p.n }); }
  return out;
}
function cleanPicks(x: unknown): Picks | null {
  if (x === undefined) return {};
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>; const out: Picks = {};
  for (const k of ["place", "from", "to"] as const) { const v = cleanPlacements(o[k]); if (v === null) return null; if (v) out[k] = v; }
  if (o.bg !== undefined) { if (!isInt(o.bg, 0, 20)) return null; out.bg = o.bg; }
  if (o.bgs !== undefined) { if (!Array.isArray(o.bgs) || o.bgs.length > 14 || !o.bgs.every((b) => isInt(b, 0, 20))) return null; out.bgs = o.bgs as number[]; }
  if (o.zone !== undefined) { if (!isZone(o.zone)) return null; out.zone = o.zone; }
  return out;
}
/** Whitelist an untrusted action; null if it is not well formed. */
export function cleanAction(x: unknown): Action | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  switch (o.t) {
    case "bid": return isInt(o.n, 0, 13) ? { t: "bid", n: o.n } : null;
    case "command": return isInt(o.bg, 0, 20) && isInt(o.n, 0, 13) ? { t: "command", bg: o.bg, n: o.n } : null;
    case "react": { const picks = cleanPicks(o.picks); return typeof o.use === "boolean" && picks ? { t: "react", use: o.use, picks } : null; }
    case "play": {
      if (typeof o.card !== "string" || o.card.length > 30 || !isZone(o.zone)) return null;
      if (o.mode === "event") { const picks = cleanPicks(o.picks); return picks ? { t: "play", card: o.card, zone: o.zone, mode: "event", picks } : null; }
      if (o.mode !== "command") return null;
      if (o.bg !== undefined && !isInt(o.bg, 0, 20)) return null;
      if (o.n !== undefined && !isInt(o.n, 0, 13)) return null;
      return { t: "play", card: o.card, zone: o.zone, mode: "command", ...(o.bg !== undefined ? { bg: o.bg } : {}), ...(o.n !== undefined ? { n: o.n } : {}) };
    }
    default: return null;
  }
}

// ---------------------------------------------------------------- setup and queries

export function shuffle<T>(arr: T[], rand: Rand): T[] {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

export function newGame(rand: Rand, ids: string[]): State {
  const deck = shuffle(ids.slice(), rand);
  const hands = { US: [deck.pop()!, deck.pop()!], USSR: [deck.pop()!, deck.pop()!] };
  const cuba = deck.pop()!;
  return {
    stage: "bid", round: 1, turns: 0, turn: null, deck, hands,
    bgs: [{ cardId: cuba, zone: "neutral", cubes: { US: 0, USSR: 0 }, faceDown: true, isCuba: true }],
    pool: { US: TOTAL_CUBES, USSR: TOTAL_CUBES }, bids: { US: null, USSR: null }, lastBids: null, play: null,
    log: ["October 1962. The world holds its breath. Bid for initiative to begin."], result: null,
  };
}

/** Who may act right now. */
export function actors(s: State): Side[] {
  switch (s.stage) {
    case "bid": return SIDES.filter((x) => s.bids[x] === null);
    case "choose": case "command": return s.turn ? [s.turn] : [];
    case "react": return s.turn ? [otherSide(s.turn)] : [];
    default: return [];
  }
}

export const cardOf = (bg: BG): Card | null => cardData(bg.cardId);
export function defconCounts(s: State, zone: Zone): Record<Defcon, number> {
  const c: Record<Defcon, number> = { orange: 0, green: 0, purple: 0 };
  for (const bg of s.bgs) if (bg.zone === zone && !bg.faceDown) { const cd = cardOf(bg); if (cd) c[cd.defcon]++; }
  return c;
}
/** Who dominates a battleground: more cubes, else whoever's sphere it is in. */
export function dominator(bg: BG): Side | null {
  if (bg.cubes.US !== bg.cubes.USSR) return bg.cubes.US > bg.cubes.USSR ? "US" : "USSR";
  return bg.zone === "neutral" ? null : bg.zone;
}
export const bgPoints = (bg: BG) => (bg.isCuba ? 2 : 1);
/** Prestige on the table (the face-down Cuba card does not count until the Aftermath, unless includeHidden). */
export function prestige(s: State, includeHidden = false): Record<Side, number> {
  const p = { US: 0, USSR: 0 };
  for (const bg of s.bgs) { if (bg.faceDown && !includeHidden) continue; const d = dominator(bg); if (d) p[d] += bgPoints(bg); }
  return p;
}
export const nukes = (s: State, side: Side) => Object.values(defconCounts(s, side)).some((n) => n >= 3);

const moveToward = (bg: BG, zone: Side) => { if (bg.zone === otherSide(zone)) bg.zone = "neutral"; else if (bg.zone === "neutral") bg.zone = zone; };
const say = (s: State, msg: string) => { s.log.push(msg); if (s.log.length > 300) s.log.splice(0, s.log.length - 300); };
const cardName = (id: string) => cardData(id)?.name ?? "a card";
/** The face-down Cuba card must not be named in the (public) log. */
const bgName = (bg: BG) => (bg.faceDown ? "Cuba" : cardName(bg.cardId));

// ---------------------------------------------------------------- events

type Role = "main" | "from" | "to";
const PLACE_TYPES = new Set(["spread_cubes", "place_on_empty_self", "place_on_opponent_held", "place_no_push_toward_self", "place_on_self_held"]);
const PLACE_PRED: Record<string, (bg: BG, side: Side) => boolean> = {
  spread_cubes: () => true, place_no_push_toward_self: () => true,
  place_on_empty_self: (bg, side) => bg.cubes[side] === 0,
  place_on_opponent_held: (bg, side) => bg.cubes[otherSide(side)] > 0,
  place_on_self_held: (bg, side) => bg.cubes[side] > 0,
};

/** May this battleground be picked for this card's Event (considered alone)? Used to highlight targets and to validate. */
export function canTarget(s: State, side: Side, cd: Card, i: number, role: Role = "main"): boolean {
  const bg = s.bgs[i];
  if (!bg) return false;
  switch (cd.eventType) {
    case "spread_cubes": case "place_no_push_toward_self": case "place_on_empty_self": case "place_on_opponent_held": case "place_on_self_held":
      return PLACE_PRED[cd.eventType](bg, side);
    case "place_and_move_toward": return true;
    case "move_between_own_and_neutral": return !bg.faceDown && (bg.zone === side || bg.zone === "neutral");
    case "redistribute_own_cubes": return !bg.faceDown && (role === "from" ? bg.cubes[side] > 0 : true);
    case "move_bg_with_ussr_cubes": return !bg.faceDown && bg.cubes[side] > 0;
    case "swap_battleground": return !bg.faceDown && bg.zone !== "neutral";
  }
}

/** Could this player use this card's Event at all right now? */
export function eventPossible(s: State, side: Side, cd: Card): boolean {
  if (cd.side !== side && cd.side !== "UN") return false;
  const any = (role: Role = "main") => s.bgs.some((_, i) => canTarget(s, side, cd, i, role));
  if (PLACE_TYPES.has(cd.eventType)) return s.pool[side] > 0 && any();
  if (cd.eventType === "redistribute_own_cubes") return any("from") && s.bgs.filter((b) => !b.faceDown).length >= 2;
  return any();
}

function sumN(list: Placement[]) { return list.reduce((t, p) => t + p.n, 0); }
function distinct(list: number[]) { return new Set(list).size === list.length; }

/** Carry out an Event for `side`; mutates s (callers work on a copy) and throws RuleError if the picks are not allowed. */
function doEvent(s: State, side: Side, cd: Card, picks: Picks) {
  const prm = cd.eventParam; const me = side;
  const bgOk = (i: number) => isInt(i, 0, s.bgs.length - 1) || bad("No such battleground.");
  switch (cd.eventType) {
    case "spread_cubes": case "place_no_push_toward_self": case "place_on_empty_self": case "place_on_opponent_held": case "place_on_self_held": {
      const pl = picks.place ?? [];
      if (!pl.length) bad("Pick at least one battleground.");
      if (pl.length > (prm.maxTargets ?? 1)) bad(`${cd.name} affects at most ${prm.maxTargets} battleground(s).`);
      pl.forEach((p) => { bgOk(p.bg); if (p.n < 1) bad("Place at least one cube on each target."); if (!canTarget(s, side, cd, p.bg)) bad("That battleground is not a legal target."); });
      if (!distinct(pl.map((p) => p.bg))) bad("Each battleground can be picked once.");
      if (sumN(pl) > (prm.maxCubes ?? 1)) bad(`${cd.name} places at most ${prm.maxCubes} cube(s).`);
      if (sumN(pl) > s.pool[me]) bad("You do not have that many cubes.");
      for (const p of pl) { s.bgs[p.bg].cubes[me] += p.n; s.pool[me] -= p.n; }
      say(s, `${me} plays ${cd.name} (Event): ${pl.map((p) => `${p.n} on ${bgName(s.bgs[p.bg])}`).join(", ")}.`);
      return;
    }
    case "place_and_move_toward": {
      if (picks.bg === undefined) bad("Pick a battleground.");
      bgOk(picks.bg!);
      const bg = s.bgs[picks.bg!]; const n = Math.min(1, s.pool[me]);
      bg.cubes[me] += n; s.pool[me] -= n; moveToward(bg, me);
      say(s, `${me} plays ${cd.name} (Event): ${n} cube(s) on ${bgName(bg)}, moved toward the ${me} sphere.`);
      return;
    }
    case "move_between_own_and_neutral": {
      const bgs = picks.bgs ?? [];
      if (!bgs.length || bgs.length > (prm.maxTargets ?? 2) || !distinct(bgs)) bad("Pick one or two battlegrounds.");
      bgs.forEach((i) => { bgOk(i); if (!canTarget(s, side, cd, i)) bad("That battleground cannot be moved."); });
      for (const i of bgs) s.bgs[i].zone = s.bgs[i].zone === me ? "neutral" : me;
      say(s, `${me} plays ${cd.name} (Event): moved ${bgs.map((i) => bgName(s.bgs[i])).join(" and ")}.`);
      return;
    }
    case "redistribute_own_cubes": {
      const from = picks.from ?? [], to = picks.to ?? [];
      if (!from.length || !to.length) bad("Pick cubes to move and where to put them.");
      if (from.length > (prm.maxFrom ?? 2) || to.length > (prm.maxTo ?? 14)) bad("Too many battlegrounds.");
      from.forEach((p) => { bgOk(p.bg); if (!canTarget(s, side, cd, p.bg, "from") || p.n < 1 || p.n > s.bgs[p.bg].cubes[me]) bad("You cannot take that many cubes from there."); });
      to.forEach((p) => { bgOk(p.bg); if (!canTarget(s, side, cd, p.bg, "to") || p.n < 1) bad("That battleground is not a legal destination."); });
      if (!distinct(from.map((p) => p.bg)) || !distinct(to.map((p) => p.bg))) bad("Each battleground can be picked once.");
      if (from.some((f) => to.some((t) => t.bg === f.bg))) bad("Place the cubes on other battlegrounds.");
      if (sumN(from) > (prm.maxCubes ?? 1)) bad(`${cd.name} moves at most ${prm.maxCubes} cube(s).`);
      if (sumN(from) !== sumN(to)) bad("Place every cube you picked up.");
      for (const p of from) s.bgs[p.bg].cubes[me] -= p.n;
      for (const p of to) s.bgs[p.bg].cubes[me] += p.n;
      say(s, `${me} plays ${cd.name} (Event): moved ${sumN(from)} cube(s) to ${to.map((p) => bgName(s.bgs[p.bg])).join(" and ")}.`);
      return;
    }
    case "move_bg_with_ussr_cubes": {
      if (picks.bg === undefined || !picks.zone) bad("Pick a battleground and where it goes.");
      bgOk(picks.bg!);
      const bg = s.bgs[picks.bg!];
      if (!canTarget(s, side, cd, picks.bg!)) bad("You need cubes on that battleground.");
      if (picks.zone === bg.zone) bad("Move it to a different zone.");
      bg.zone = picks.zone!;
      say(s, `${me} plays ${cd.name} (Event): ${bgName(bg)} moved to ${picks.zone === "neutral" ? "the neutral zone" : `the ${picks.zone} sphere`}.`);
      return;
    }
    case "swap_battleground": {
      if (picks.bg === undefined) bad("Pick a battleground.");
      bgOk(picks.bg!);
      const bg = s.bgs[picks.bg!];
      if (!canTarget(s, side, cd, picks.bg!)) bad("Pick a battleground in a sphere of influence.");
      bg.zone = otherSide(bg.zone as Side);
      say(s, `${me} plays ${cd.name} (Event): ${bgName(bg)} moved to the ${bg.zone} sphere.`);
      return;
    }
  }
}

// ---------------------------------------------------------------- the state machine

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** Take a card from hand and put it face-up on the table as the newest battleground. */
function placeCard(s: State, side: Side, card: string, zone: Zone) {
  const i = s.hands[side].indexOf(card);
  if (i < 0) bad("That card is not in your hand.");
  if (zone !== side && zone !== "neutral") bad("Place the card in your sphere or the neutral zone.");
  s.hands[side].splice(i, 1);
  s.bgs.push({ cardId: card, zone, cubes: { US: 0, USSR: 0 }, faceDown: false, isCuba: false });
  s.play = { card, bg: s.bgs.length - 1 };
  say(s, `${side} plays ${cardName(card)} face-up in the ${zone === "neutral" ? "neutral zone" : `${side} sphere`}.`);
}
/** The table as it will be once `side` has placed `card` (for previewing choices before committing them). */
export function previewPlace(s: State, side: Side, card: string, zone: Zone): State { const c = copy(s); placeCard(c, side, card, zone); return c; }

function doCommand(s: State, side: Side, bgIdx: number, n: number) {
  const cd = cardData(s.play!.card)!;
  if (!isInt(bgIdx, 0, s.bgs.length - 1)) bad("No such battleground.");
  const lo = Math.min(1, s.pool[side]), hi = Math.min(cd.commandMax, s.pool[side]);
  if (!isInt(n, lo, hi)) bad(`Place between ${lo} and ${hi} cube(s).`);
  const bg = s.bgs[bgIdx];
  bg.cubes[side] += n; s.pool[side] -= n; moveToward(bg, side);
  say(s, `${side} Command: ${n} cube(s) on ${bgName(bg)}.`);
}

function finishTurn(s: State, side: Side) {
  s.play = null;
  if (s.deck.length) s.hands[side].push(s.deck.pop()!);
  s.turns++;
  if (s.deck.length === 0 && s.hands.US.length <= 1 && s.hands.USSR.length <= 1 && s.turns >= 2) { aftermath(s); return; }
  if (s.turns >= 2) {
    s.round++; s.turns = 0; s.stage = "bid"; s.turn = null; s.bids = { US: null, USSR: null };
    say(s, `Round ${s.round}. Bid for initiative.`);
    return;
  }
  s.turn = otherSide(side); s.stage = "choose";
  if (!s.hands[s.turn].length) finishTurn(s, s.turn); // nothing to play (cannot normally happen)
}

function aftermath(s: State) {
  say(s, "The crisis reaches its conclusion…");
  const cuba = s.bgs.find((b) => b.isCuba); if (cuba) cuba.faceDown = false;
  for (const side of SIDES) for (const card of s.hands[side].splice(0)) s.bgs.push({ cardId: card, zone: side, cubes: { US: 0, USSR: 0 }, faceDown: false, isCuba: false });
  const scores = prestige(s);
  const nuke = { US: nukes(s, "US"), USSR: nukes(s, "USSR") };
  const cubeBonus: Side | null = s.pool.US === s.pool.USSR ? null : s.pool.US > s.pool.USSR ? "US" : "USSR";
  if (cubeBonus) scores[cubeBonus]++;
  let winner: Side | null = null;
  if (nuke.US && nuke.USSR) winner = null;
  else if (nuke.US || nuke.USSR) winner = nuke.US ? "USSR" : "US";
  else if (scores.US !== scores.USSR) winner = scores.US > scores.USSR ? "US" : "USSR";
  const result: Result = { winner, nuke, scores, cubeBonus };
  s.result = result; s.stage = "over"; s.turn = null; s.play = null;
  say(s, nuke.US && nuke.USSR ? "GAME OVER: mutual annihilation." : nuke.US || nuke.USSR ? `GAME OVER: ${nuke.US ? "US" : "USSR"} triggered nuclear war; ${winner} wins.` : winner ? `GAME OVER: ${winner} wins, ${scores[winner]} Prestige to ${scores[otherSide(winner)]}.` : `GAME OVER: a tie at ${scores.US} Prestige.`);
}

function resolveBids(s: State, rand: Rand) {
  const b = { US: s.bids.US!, USSR: s.bids.USSR! };
  s.pool.US -= b.US; s.pool.USSR -= b.USSR;
  s.lastBids = b; s.bids = { US: null, USSR: null };
  let msg = `US bid ${b.US}, USSR bid ${b.USSR}. `;
  if (b.US !== b.USSR) { s.turn = b.US > b.USSR ? "US" : "USSR"; msg += `${s.turn} wins initiative and plays first.`; }
  else { s.turn = rand() < 0.5 ? "US" : "USSR"; msg += `A tie! A coin flip says ${s.turn} plays first.`; }
  say(s, msg);
  s.stage = "choose"; s.turns = 0;
  if (!s.hands[s.turn].length) finishTurn(s, s.turn);
}

/** Apply one action by `side`. Returns the new state; throws RuleError (leaving `s` untouched) if the action is not allowed. */
export function apply(s0: State, side: Side, a: Action, rand: Rand = Math.random): State {
  const s = copy(s0);
  if (s.stage === "over") bad("The game is over.");
  if (!actors(s).includes(side)) bad("It is not your move.");
  switch (a.t) {
    case "bid": {
      if (s.stage !== "bid") bad("It is not time to bid.");
      if (!isInt(a.n, 0, s.pool[side])) bad(`Bid between 0 and ${s.pool[side]} cubes.`);
      s.bids[side] = a.n;
      if (s.bids.US !== null && s.bids.USSR !== null) resolveBids(s, rand);
      return s;
    }
    case "play": {
      if (s.stage !== "choose") bad("It is not time to play a card.");
      const cd = cardData(a.card); if (!cd) bad("Unknown card.");
      placeCard(s, side, a.card, a.zone);
      if (a.mode === "event") {
        if (cd!.side !== side && cd!.side !== "UN") bad("You can only use the Event of your own or a UN card.");
        doEvent(s, side, cd!, a.picks);
        finishTurn(s, side); return s;
      }
      if (cd!.side === otherSide(side)) {
        // the opponent's card: they may use its Event first, then you take your Command
        if (a.bg !== undefined || a.n !== undefined) bad("Choose your Command after the opponent has decided whether to react.");
        const other = otherSide(side);
        s.stage = eventPossible(s, other, cd!) ? "react" : "command";
        if (s.stage === "react") say(s, `${other} may use the ${cd!.name} Event before ${side}'s Command.`);
        return s;
      }
      if (a.bg === undefined || a.n === undefined) bad("Pick a battleground and how many cubes.");
      doCommand(s, side, a.bg!, a.n!);
      finishTurn(s, side); return s;
    }
    case "react": {
      if (s.stage !== "react") bad("Nothing to react to.");
      const cd = cardData(s.play!.card)!;
      if (a.use) {
        if (!eventPossible(s, side, cd)) bad("You cannot use that Event.");
        doEvent(s, side, cd, a.picks ?? {});
      } else say(s, `${side} lets it pass.`);
      s.stage = "command";
      return s;
    }
    case "command": {
      if (s.stage !== "command") bad("It is not time for a Command.");
      doCommand(s, side, a.bg, a.n);
      finishTurn(s, side); return s;
    }
  }
}

/** For the AI: try a Command with the opponent's card, skipping the reaction step (the AI cannot know whether they would react). */
export function playDirect(s0: State, side: Side, card: string, zone: Zone, bg: number, n: number): State {
  const s = copy(s0);
  placeCard(s, side, card, zone); doCommand(s, side, bg, n); finishTurn(s, side);
  return s;
}

/** What a player may see: the other player's hand and bid, the deck and the face-down Cuba card are hidden. */
export function redactFor(s: State, viewer: Side): State {
  const v = copy(s);
  v.deck = v.deck.map(() => "");
  v.hands[otherSide(viewer)] = v.hands[otherSide(viewer)].map(() => "");
  for (const bg of v.bgs) if (bg.faceDown) bg.cardId = "";
  if (v.bids[otherSide(viewer)] !== null) v.bids[otherSide(viewer)] = -1;
  return v;
}
