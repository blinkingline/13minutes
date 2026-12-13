import { describe, expect, it } from "vitest";
import { chooseAction } from "../ai";
import { Action, RuleError, actors, apply, canTarget, cardData, cleanAction, prestige, redactFor, startingState } from "./index";
import type { Side, State } from "./types";

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const cubesOn = (s: State, side: Side) => s.bgs.reduce((t, b) => t + b.cubes[side], 0);

/** Play a whole game with the computer on both sides. */
function playOut(seed: number): State {
  const r = rng(seed); let s = startingState(r); let guard = 0;
  while (s.stage !== "over") {
    if (++guard > 400) throw new Error("game did not end");
    const side = actors(s)[0];
    s = apply(s, side, chooseAction(s, side, r), r);
  }
  return s;
}

describe("rules", () => {
  it("deals 2 + 2 cards, a face-down Cuba and an 8-card deck", () => {
    const s = startingState(rng(1));
    expect(s.hands.US).toHaveLength(2); expect(s.hands.USSR).toHaveLength(2); expect(s.deck).toHaveLength(8);
    expect(s.bgs).toHaveLength(1); expect(s.bgs[0]).toMatchObject({ faceDown: true, isCuba: true, zone: "neutral" });
    expect(new Set([...s.deck, ...s.hands.US, ...s.hands.USSR, s.bgs[0].cardId]).size).toBe(13);
  });

  it("keeps bids secret until both are in, removes them from supply, and gives the high bidder the first turn", () => {
    let s = startingState(rng(2));
    s = apply(s, "US", { t: "bid", n: 3 });
    expect(actors(s)).toEqual(["USSR"]);
    expect(redactFor(s, "USSR").bids.US).toBe(-1);
    expect(() => apply(s, "US", { t: "bid", n: 1 })).toThrow(RuleError);
    expect(() => apply(s, "USSR", { t: "bid", n: 14 })).toThrow(RuleError);
    s = apply(s, "USSR", { t: "bid", n: 1 });
    expect(s).toMatchObject({ stage: "choose", turn: "US", pool: { US: 10, USSR: 12 }, lastBids: { US: 3, USSR: 1 } });
  });

  it("a Command places cubes, moves the card toward you, and the turn passes", () => {
    let s = startingState(rng(3));
    s = apply(s, "US", { t: "bid", n: 2 }); s = apply(s, "USSR", { t: "bid", n: 0 });
    const card = s.hands.US.find((c) => cardData(c)!.side !== "USSR")!;
    const max = cardData(card)!.commandMax;
    const before = s.hands.US.length;
    s = apply(s, "US", { t: "play", card, zone: "neutral", mode: "command", bg: 1, n: 1 });
    expect(s.bgs[1]).toMatchObject({ cardId: card, zone: "US", cubes: { US: 1, USSR: 0 } });
    expect(s.turn).toBe("USSR"); expect(s.hands.US).toHaveLength(before); // drew a replacement
    expect(max).toBeGreaterThanOrEqual(1);
    expect(s.pool.US).toBe(10);
  });

  it("rejects moves out of turn, cards not in hand, and too many cubes", () => {
    let s = startingState(rng(4));
    s = apply(s, "US", { t: "bid", n: 1 }); s = apply(s, "USSR", { t: "bid", n: 0 });
    expect(() => apply(s, "USSR", { t: "play", card: s.hands.USSR[0], zone: "neutral", mode: "command", bg: 0, n: 1 })).toThrow("not your move");
    expect(() => apply(s, "US", { t: "play", card: "nope", zone: "US", mode: "command", bg: 0, n: 1 })).toThrow(RuleError);
    const own = s.hands.US.find((c) => cardData(c)!.side !== "USSR");
    if (own) expect(() => apply(s, "US", { t: "play", card: own, zone: "US", mode: "command", bg: 0, n: 9 })).toThrow(RuleError);
  });

  it("playing the opponent's card lets them react with its Event before your Command", () => {
    let s = startingState(rng(5));
    // arrange: US holds a USSR card (Fidel Castro), USSR has cubes on Cuba
    s.hands.US = ["fidel", s.hands.US.find((c) => c !== "fidel") ?? "excomm"]; s.deck = s.deck.filter((c) => !s.hands.US.includes(c));
    s.hands.USSR = s.hands.USSR.filter((c) => !s.hands.US.includes(c)); while (s.hands.USSR.length < 2) s.hands.USSR.push("xx");
    s.bgs[0].cubes.USSR = 2; s.pool.USSR = 11;
    s = apply(s, "US", { t: "bid", n: 1 }); s = apply(s, "USSR", { t: "bid", n: 0 });
    s = apply(s, "US", { t: "play", card: "fidel", zone: "neutral", mode: "command" });
    expect(s.stage).toBe("react"); expect(actors(s)).toEqual(["USSR"]);
    expect(() => apply(s, "US", { t: "command", bg: 0, n: 1 })).toThrow("not your move");
    s = apply(s, "USSR", { t: "react", use: true, picks: { place: [{ bg: 0, n: 3 }] } });
    expect(s.bgs[0].cubes.USSR).toBe(5); expect(s.stage).toBe("command");
    s = apply(s, "US", { t: "command", bg: 0, n: 1 });
    expect(s.bgs[0].cubes.US).toBe(1); expect(s.turn).toBe("USSR");
  });

  it("validates Event picks against the card", () => {
    let s = startingState(rng(6));
    s.hands.US[0] = "excomm"; s.bgs[0].cubes.US = 1; // EXCOMM: only battlegrounds where you have no cubes
    s = apply(s, "US", { t: "bid", n: 1 }); s = apply(s, "USSR", { t: "bid", n: 0 });
    expect(() => apply(s, "US", { t: "play", card: "excomm", zone: "US", mode: "event", picks: { place: [{ bg: 0, n: 1 }] } })).toThrow(RuleError); // Cuba already has a US cube
    expect(() => apply(s, "US", { t: "play", card: "excomm", zone: "US", mode: "event", picks: { place: [] } })).toThrow(RuleError);
    const t = apply(s, "US", { t: "play", card: "excomm", zone: "US", mode: "event", picks: { place: [{ bg: 1, n: 2 }] } });
    expect(t.bgs[1].cubes.US).toBe(2); expect(t.pool.US).toBe(10);
    expect(canTarget(s, "US", cardData("excomm")!, 0)).toBe(false);
  });

  it("never names the face-down Cuba card in the log or leaks hidden cards in a redacted view", () => {
    const s = playOut(11);
    const cuba = s.bgs.find((b) => b.isCuba)!.cardId;
    expect(s.stage).toBe("over");
    let mid = startingState(rng(12)); mid = apply(mid, "US", { t: "bid", n: 1 }); mid = apply(mid, "USSR", { t: "bid", n: 0 });
    const v = redactFor(mid, "US");
    expect(v.deck.every((c) => c === "")).toBe(true); expect(v.hands.USSR.every((c) => c === "")).toBe(true); expect(v.bgs[0].cardId).toBe("");
    expect(v.hands.US).toEqual(mid.hands.US);
    const hiddenName = cardData(mid.bgs[0].cardId)!.name;
    expect(mid.log.join("|")).not.toContain(hiddenName);
    expect(cuba).toBeTruthy();
  });

  it("cleanAction whitelists", () => {
    expect(cleanAction({ t: "bid", n: 2 })).toEqual({ t: "bid", n: 2 });
    expect(cleanAction({ t: "bid", n: -1 })).toBeNull();
    expect(cleanAction({ t: "play", card: "excomm", zone: "mars", mode: "command" })).toBeNull();
    expect(cleanAction({ t: "react", use: true, picks: { place: "x" } })).toBeNull();
    expect(cleanAction("hi")).toBeNull();
    expect(cleanAction({ t: "play", card: "excomm", zone: "US", mode: "event", picks: { place: [{ bg: 1, n: 2 }], junk: 1 } })).toEqual({ t: "play", card: "excomm", zone: "US", mode: "event", picks: { place: [{ bg: 1, n: 2 }] } });
  });
});

describe("computer opponent", () => {
  it("plays 150 complete games against itself without an illegal move, conserving cubes", () => {
    const outcomes = { US: 0, USSR: 0, none: 0, nuke: 0 };
    for (let seed = 1; seed <= 150; seed++) {
      const s = playOut(seed);
      expect(s.result).toBeTruthy();
      for (const side of ["US", "USSR"] as Side[]) { expect(s.pool[side] + cubesOn(s, side)).toBeLessThanOrEqual(13); expect(s.pool[side]).toBeGreaterThanOrEqual(0); }
      const r = s.result!;
      (r.winner ? (outcomes[r.winner as Side]++) : outcomes.none++);
      if (r.nuke.US || r.nuke.USSR) outcomes.nuke++;
      expect(s.hands.US.length + s.hands.USSR.length).toBe(0);
      expect(prestige(s).US + prestige(s).USSR).toBeLessThanOrEqual(s.bgs.length + 1);
    }
    // not a rigged board: both sides win sometimes
    expect(outcomes.US).toBeGreaterThan(10); expect(outcomes.USSR).toBeGreaterThan(10);
    // the computer must avoid starting nuclear wars most of the time
    expect(outcomes.nuke).toBeLessThan(75);
  });

  it("answers every stage with a legal action", () => {
    const r = rng(77); let s = startingState(r);
    for (let i = 0; i < 20 && s.stage !== "over"; i++) {
      const side = actors(s)[0];
      const a: Action = chooseAction(s, side, r);
      expect(() => apply(s, side, a, r)).not.toThrow();
      s = apply(s, side, a, r);
    }
  });
});
