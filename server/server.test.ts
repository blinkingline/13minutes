import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { RunningServer, startServer } from "./index";
import { EXPIRE_MS, type C2S, type S2C } from "../src/protocol";
import { actors, cardData } from "../src/engine";
import { chooseAction } from "../src/ai";
import type { Side, State } from "../src/engine/types";
import { COOKIE, signSession } from "../src/vendor/geebkit/session";
import type { GameEvent } from "../src/vendor/geebkit/hub-client";

const dirs: string[] = []; const servers: RunningServer[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.close(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

async function boot(o: { dir?: string; now?: () => number; geeb?: Parameters<typeof startServer>[0]["geeb"]; maxMsgPerSec?: number } = {}) {
  const d = o.dir ?? mkdtempSync(path.join(tmpdir(), "tm-")); if (!o.dir) dirs.push(d);
  const s = await startServer({ port: 0, dataDir: d, host: "127.0.0.1", now: o.now, geeb: o.geeb, maxMsgPerSec: o.maxMsgPerSec }); servers.push(s);
  return { s, d };
}
function client(port: number, headers?: Record<string, string>) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers }); const inbox: S2C[] = [];
  const waiters: ((m: S2C) => boolean)[] = [];
  ws.on("message", (raw) => { const m = JSON.parse(raw.toString()) as S2C; inbox.push(m); for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i](m)) waiters.splice(i, 1); });
  const open = new Promise<void>((r) => ws.on("open", () => r()));
  return {
    ws, inbox, open, state: null as State | null,
    send: (m: C2S) => ws.send(JSON.stringify(m)),
    next: <T extends S2C["t"]>(t: T) => new Promise<Extract<S2C, { t: T }>>((res) => {
      const hit = inbox.find((m) => m.t === t); if (hit) { inbox.splice(inbox.indexOf(hit), 1); res(hit as never); return; }
      waiters.push((m) => { if (m.t !== t) return false; inbox.splice(inbox.indexOf(m), 1); res(m as never); return true; });
    }),
  };
}
const room = "abcdefgh12";

describe("server", () => {
  it("seats two players by the creator's side, hides the other player's cards and bid, and survives a restart", async () => {
    let { s, d } = await boot();
    const a = client(s.port), b = client(s.port); await a.open; await b.open;
    a.send({ t: "hello", room, opts: { side: "USSR" } }); const wa = await a.next("welcome");
    b.send({ t: "hello", room }); const wb = await b.next("welcome");
    expect([wa.seat, wb.seat]).toEqual([0, 1]);
    expect(wa.state.sides).toEqual(["USSR", "US"]);
    // each sees their own hand but blanks for the other's, the deck and the face-down Cuba card
    expect(wa.state.hands.USSR.every((c) => c)).toBe(true); expect(wa.state.hands.US.every((c) => c === "")).toBe(true);
    expect(wb.state.hands.US.every((c) => c)).toBe(true); expect(wb.state.hands.USSR.every((c) => c === "")).toBe(true);
    expect(wa.state.deck.every((c) => c === "")).toBe(true); expect(wa.state.bgs[0].cardId).toBe("");
    // secret bids
    a.send({ t: "act", action: { t: "bid", n: 2 } });
    const u1 = await b.next("update"); await a.next("update");
    expect(u1.state.bids.USSR).toBe(-1); expect(u1.state.stage).toBe("bid");
    a.send({ t: "act", action: { t: "bid", n: 1 } });
    expect((await a.next("err")).msg).toMatch(/not your move/i);
    b.send({ t: "act", action: { t: "bid", n: 99 } as never });
    expect((await b.next("err")).msg).toBeTruthy(); // junk is refused
    b.send({ t: "act", action: { t: "bid", n: 0 } });
    const u2 = await b.next("update"); await a.next("update");
    expect(u2.state).toMatchObject({ stage: "choose", turn: "USSR", lastBids: { USSR: 2, US: 0 } });
    // out of turn
    b.send({ t: "act", action: { t: "play", card: u2.state.hands.US[0], zone: "neutral", mode: "command", bg: 0, n: 1 } });
    expect((await b.next("err")).msg).toMatch(/not your move/i);

    await s.close(); servers.length = 0;
    ({ s } = await boot({ dir: d }));
    const a2 = client(s.port); await a2.open;
    a2.send({ t: "hello", room, token: wa.token });
    const back = await a2.next("welcome");
    expect(back.seat).toBe(0); expect(back.state.stage).toBe("choose"); expect(back.state.pool.USSR).toBe(11);
  });

  it("plays a whole game with the computer on both seats, reports it to the hub, and rematches with the sides swapped", async () => {
    const sent: GameEvent[] = [];
    const geeb = { secret: "sekrit", send: (e: GameEvent) => sent.push(e) };
    const cookie = (n: string) => ({ cookie: `${COOKIE}=${signSession("sekrit", { sub: "u:" + n, name: n })}` });
    const { s } = await boot({ geeb, maxMsgPerSec: 100000 });
    const a = client(s.port, cookie("Ann")), b = client(s.port, cookie("Bob")); await a.open; await b.open;
    a.send({ t: "hello", room, opts: { side: "US" } }); a.state = (await a.next("welcome")).state;
    b.send({ t: "hello", room }); const wb = await b.next("welcome"); b.state = wb.state;
    expect(wb.names).toEqual(["Ann", "Bob"]);
    let updates = 0;
    [a, b].forEach((c, i) => c.ws.on("message", (raw) => { const m = JSON.parse(raw.toString()) as S2C; if (m.t === "update" || m.t === "reset") { c.state = m.state; if (i === 0) updates++; } }));
    const seatOf = (side: Side) => a.state!.sides!.indexOf(side);
    for (let n = 0; n < 400 && a.state!.stage !== "over"; n++) {
      const who = actors(a.state!)[0]; const from = updates;
      const c = [a, b][seatOf(who)];
      c.send({ t: "act", action: chooseAction(c.state!, who) }); // each client only knows its own redacted view
      for (let w = 0; w < 500 && updates === from; w++) await new Promise((x) => setTimeout(x, 2));
    }
    expect(a.state!.stage).toBe("over");
    // at the end everything is revealed to both
    expect(a.state!.bgs.every((bg) => cardData(bg.cardId))).toBe(true);
    const last = sent.at(-1)!;
    expect(last.status).toBe("over"); expect(last.game).toBe("13minutes");
    const res = a.state!.result!;
    expect(last.result?.winners).toEqual(res.winner ? [a.state!.sides!.indexOf(res.winner)] : []);
    expect(last.players.map((p) => p?.name)).toEqual(["Ann", "Bob"]);
    a.send({ t: "rematch" }); expect((await b.next("rematch")).from).toBe(0);
    b.send({ t: "rematch" });
    const reset = await a.next("reset"); await b.next("reset");
    expect(reset.state.stage).toBe("bid"); expect(reset.state.sides).toEqual(["USSR", "US"]);
    expect(sent.at(-1)!.status).toBe("active");
  }, 90000);

  it("cancels an idle game and tells both players", async () => {
    let t = 1_000_000;
    const { s } = await boot({ now: () => t });
    const a = client(s.port), b = client(s.port); await a.open; await b.open;
    a.send({ t: "hello", room }); await a.next("welcome"); b.send({ t: "hello", room }); await b.next("welcome");
    t += EXPIRE_MS + 1000; s.sweepNow();
    expect((await a.next("cancelled")).meta.cancelled).toBe(true); await b.next("cancelled");
  });
});
