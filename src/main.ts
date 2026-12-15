import "./vendor/geebkit/theme.css";
import "./style.css";
import { chooseAction } from "./ai";
import {
  Action, Card, Picks, Placement, RuleError, actors, apply, canTarget, cardData, defconCounts, dominator, bgPoints, eventPossible, previewPlace, prestige, redactFor, startingState,
} from "./engine";
import { Side, State, TOTAL_CUBES, Zone, otherSide } from "./engine/types";
import { CUBA_SVG } from "./ui/cuba";
import { Net, NetStatus, getToken, saveToken } from "./net";
import type { Meta, S2C, SeatNames } from "./protocol";
import { NextInfo, PlayInfo, bggButtonHtml, fetchNext, fetchPlay, logPlayOnBgg, parseRoomHash, playSummary, seatLink, signInUrl, watchLogged } from "./vendor/geebkit/client";

const BGG_ID = 203828; // BoardGameGeek id of 13 Minutes

const HUB: string = import.meta.env.VITE_HUB_URL ?? "";
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ------------------------------------------------------------------ game being shown

type Mode = "intro" | "ai" | "online";
let mode: Mode = "intro";
let introMode: "ai" | "online" = "ai";

interface Online {
  room: string; net: Net; state: State | null; seat: 0 | 1; status: NetStatus;
  present: [boolean, boolean]; joined: [boolean, boolean]; names: SeatNames; account: { name: string } | null;
  meta: Meta | null; next: NextInfo | null; play: PlayInfo | null; full: boolean; rematchAsked: boolean; oppRematch: boolean;
}
let online: Online | null = null;
let local: { state: State; me: Side } | null = null;
let nextTimer = 0, aiTimer = 0;
let pendingOpts: { side?: Side | "random" } | undefined;

/** The side you play. */
const me = (): Side => (online ? (online.state?.sides?.[online.seat] ?? "US") : local!.me);
const opp = (): Side => otherSide(me());
/** What you may see: the other player's hand and bid, the deck and the Cuba card are hidden (also against the computer). */
let viewCache: { src: State; out: State } | null = null;
const view = (): State => {
  if (online) return online.state!;
  if (viewCache?.src !== local!.state) viewCache = { src: local!.state, out: redactFor(local!.state, local!.me) };
  return viewCache.out;
};
const oppName = (): string => (online ? (online.names[1 - online.seat] ?? "Your friend") : "The computer");
/** The opponent, mid-sentence. */
const oppMid = (): string => (online ? (online.names[1 - online.seat] ?? "your friend") : "the computer");
const canAct = (): boolean => !online || (online.status === "open" && online.joined[0] && online.joined[1] && !online.meta?.cancelled);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e;
}
let toastTimer = 0;
function toast(msg: string) {
  document.querySelector(".toast")?.remove();
  const t = el("div", "toast", msg); document.body.appendChild(t);
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => t.remove(), 3500);
}

// ------------------------------------------------------------------ what the player is in the middle of choosing

interface Scratch {
  card: string | null; zone: Zone | null; mode: "command" | "event" | null; cubes: number;
  place: Placement[]; bgs: number[]; from: Placement[]; to: Placement[]; step: "from" | "to"; downed: number | null;
}
const fresh = (): Scratch => ({ card: null, zone: null, mode: null, cubes: 1, place: [], bgs: [], from: [], to: [], step: "from", downed: null });
let sc: Scratch = fresh();
let bidValue = 0;
let overlayOpen = false;
let shownBids = "";
let resultsHidden = false;

const sum = (l: Placement[]) => l.reduce((t, p) => t + p.n, 0);

/** The table with the card you are playing already on it (that is what battleground numbers in your picks refer to). */
function board(): State {
  const v = view();
  if (v.stage === "choose" && sc.card && sc.zone) { try { return previewPlace(v, me(), sc.card, sc.zone); } catch { return v; } }
  return v;
}
/** The card whose Event/Command is being decided right now (if any). */
function activeCard(): Card | null {
  const v = view();
  if ((v.stage === "react" || v.stage === "command") && v.play) return cardData(v.play.card);
  return sc.card ? cardData(sc.card) : null;
}
const isMyTurnToPlay = () => { const v = view(); return canAct() && v.stage === "choose" && v.turn === me(); };
const isReacting = () => { const v = view(); return canAct() && v.stage === "react" && v.turn === opp(); };
const isMyCommand = () => { const v = view(); return canAct() && v.stage === "command" && v.turn === me(); };

function cubeBudget(cd: Card): number {
  const b = board(); const pool = b.pool[me()];
  if (sc.mode === "command" || isMyCommand()) return Math.min(cd.commandMax, pool);
  const p = cd.eventParam;
  if (cd.eventType === "redistribute_own_cubes") return sc.step === "from" ? Math.min((p.maxCubes ?? 1) - sum(sc.from), 99) : sum(sc.from) - sum(sc.to);
  return Math.min((p.maxCubes ?? 1) - sum(sc.place), pool - sum(sc.place));
}
const PLACE_KINDS = new Set(["spread_cubes", "place_on_empty_self", "place_on_opponent_held", "place_no_push_toward_self", "place_on_self_held"]);

function clampCubes(cd: Card) {
  let hi = cubeBudget(cd);
  if (sc.mode === "event" && cd.eventType === "redistribute_own_cubes" && sc.step === "from") hi = Math.min(hi, 13);
  sc.cubes = Math.max(Math.min(1, hi), Math.min(hi, sc.cubes));
}

/** May this battleground be clicked right now? */
function selectable(i: number): boolean {
  const b = board(); const cd = activeCard(); if (!cd || !canAct()) return false;
  const commanding = isMyCommand() || (isMyTurnToPlay() && sc.zone && sc.mode === "command");
  if (commanding) return !!b.bgs[i];
  const eventing = (isMyTurnToPlay() && sc.zone && sc.mode === "event") || (isReacting() && sc.mode === "event");
  if (!eventing) return false;
  switch (cd.eventType) {
    case "move_between_own_and_neutral": return canTarget(b, me(), cd, i) && !sc.bgs.includes(i);
    case "redistribute_own_cubes":
      if (sc.step === "from") return canTarget(b, me(), cd, i, "from") && !sc.from.some((p) => p.bg === i);
      return canTarget(b, me(), cd, i, "to") && !sc.from.some((p) => p.bg === i) && !sc.to.some((p) => p.bg === i);
    case "move_bg_with_ussr_cubes": return sc.downed === null && canTarget(b, me(), cd, i);
    default:
      if (PLACE_KINDS.has(cd.eventType)) return canTarget(b, me(), cd, i) && !sc.place.some((p) => p.bg === i);
      return canTarget(b, me(), cd, i);
  }
}

// ------------------------------------------------------------------ sending moves

function dispatch(a: Action) {
  if (online) {
    if (!canAct()) return;
    online.net.send({ t: "act", action: a });
    return; // the server's update redraws everything
  }
  const l = local!;
  try { l.state = apply(l.state, l.me, a); }
  catch (e) { toast(e instanceof RuleError ? e.message : "That move is not allowed."); return; }
  afterStateChange();
}
function afterStateChange() {
  sc = fresh(); bidValue = 0; resultsHidden = false;
  checkBidOverlay(); render(); aiStep();
}
function aiStep() {
  clearTimeout(aiTimer);
  if (mode !== "ai" || overlayOpen || !local) return;
  const s = local.state, ai = otherSide(local.me);
  if (s.stage === "over" || !actors(s).includes(ai)) return;
  aiTimer = window.setTimeout(() => {
    if (mode !== "ai" || !local || local.state !== s) return;
    try { local.state = apply(s, ai, chooseAction(s, ai)); } catch (e) { console.error(e); toast("The computer got confused; please start a new game."); return; }
    afterStateChange();
  }, s.stage === "bid" ? 0 : 700);
}

function submitEvent(picks: Picks) {
  const v = view();
  if (v.stage === "react") dispatch({ t: "react", use: true, picks });
  else dispatch({ t: "play", card: sc.card!, zone: sc.zone!, mode: "event", picks });
}

// ------------------------------------------------------------------ clicks

function clickBG(i: number) {
  if (!selectable(i)) return;
  const b = board(), cd = activeCard()!, side = me();
  if (isMyCommand()) { dispatch({ t: "command", bg: i, n: sc.cubes }); return; }
  if (sc.mode === "command") { dispatch({ t: "play", card: sc.card!, zone: sc.zone!, mode: "command", bg: i, n: sc.cubes }); return; }
  const budget = cubeBudget(cd);
  switch (cd.eventType) {
    case "place_and_move_toward": case "swap_battleground": submitEvent({ bg: i }); return;
    case "move_bg_with_ussr_cubes": sc.downed = i; render(); return;
    case "move_between_own_and_neutral":
      sc.bgs.push(i);
      if (sc.bgs.length >= (cd.eventParam.maxTargets ?? 2) || !b.bgs.some((_, j) => !sc.bgs.includes(j) && canTarget(b, side, cd, j))) submitEvent({ bgs: sc.bgs }); else render();
      return;
    case "redistribute_own_cubes": {
      if (sc.step === "from") {
        const n = Math.max(1, Math.min(sc.cubes, b.bgs[i].cubes[side], budget));
        sc.from.push({ bg: i, n });
        if (sc.from.length >= (cd.eventParam.maxFrom ?? 2) || sum(sc.from) >= (cd.eventParam.maxCubes ?? 1)) sc.step = "to";
        sc.cubes = 1;
      } else {
        const n = cd.eventParam.maxTo === 1 ? budget : Math.max(1, Math.min(sc.cubes, budget));
        sc.to.push({ bg: i, n });
        if (sum(sc.to) >= sum(sc.from)) { submitEvent({ from: sc.from, to: sc.to }); return; }
      }
      clampCubes(cd); render(); return;
    }
    default: {
      const n = Math.max(1, Math.min(sc.cubes, budget));
      sc.place.push({ bg: i, n });
      const left = cubeBudget(cd);
      if (sc.place.length >= (cd.eventParam.maxTargets ?? 1) || left <= 0 || !b.bgs.some((_, j) => !sc.place.some((p) => p.bg === j) && canTarget(b, side, cd, j))) { submitEvent({ place: sc.place }); return; }
      clampCubes(cd); render();
    }
  }
}

function startEvent() {
  const cd = activeCard(); if (!cd) return;
  sc.mode = "event"; sc.place = []; sc.bgs = []; sc.from = []; sc.to = []; sc.step = "from"; sc.downed = null;
  sc.cubes = Math.max(1, cubeBudget(cd)); clampCubes(cd);
  render();
}
function startCommand() {
  const cd = activeCard(); if (!cd) return;
  if (cd.side === opp()) { dispatch({ t: "play", card: sc.card!, zone: sc.zone!, mode: "command" }); return; } // the opponent may react first
  sc.mode = "command"; sc.cubes = Math.max(1, Math.min(cd.commandMax, board().pool[me()])); render();
}
function adjustCubes(d: number) {
  const cd = activeCard(); if (!cd) return;
  sc.cubes += d; clampCubes(cd); render();
}

// ------------------------------------------------------------------ drawing

const defconLetter = (c: string) => (c === "orange" ? "M" : c === "green" ? "P" : "W");
const sideColor = (s: string) => (s === "US" ? "#c8d8e8" : s === "USSR" ? "#e8c8c8" : "#d8d8c8");
const bannerCls = (s: string) => (s === "US" ? "us" : s === "USSR" ? "ussr" : "neutral");

function renderCubes(id: string, side: Side, pool: number) {
  const e = $(id); e.innerHTML = "";
  for (let i = 0; i < TOTAL_CUBES; i++) e.appendChild(el("div", `cube ${side === "US" ? "us" : "ussr"}${i >= pool ? " used" : ""}`));
}

function cubeStrip(bg: { cubes: Record<Side, number> }): string {
  const us = bg.cubes.US, ussr = bg.cubes.USSR;
  return us + ussr > 0 ? `<div class="bg-cubes">${'<div class="cube us"></div>'.repeat(us)}${'<div class="cube ussr"></div>'.repeat(ussr)}</div>` : "";
}

function render() {
  $("intro-screen").classList.toggle("active", mode === "intro");
  $("game-screen").classList.toggle("active", mode !== "intro");
  renderOnlineBar();
  if (mode === "intro") { renderIntro(); return; }
  if (online?.full) { renderNotice("This game already has two players."); return; }
  if (online && !online.state) { renderNotice("Joining the game…"); return; }
  const b = board(), v = view(), my = me(), op = opp();
  const phaseNames: Record<string, string> = { bid: "INITIATIVE", choose: "STRATEGY", react: "STRATEGY", command: "STRATEGY", over: "GAME OVER" };
  $("phase-indicator").textContent = phaseNames[v.stage];
  const person = (s: Side) => (s === "US" ? "KENNEDY — UNITED STATES" : "KHRUSHCHEV — SOVIET UNION");
  $("player-name-display").textContent = person(my); $("player-name-display").className = "player-name " + (my === "US" ? "us" : "ussr");
  const oppLabel = online ? oppName().toUpperCase() : "CPU";
  $("cpu-name-display").textContent = `${oppLabel} — ${op === "US" ? "KENNEDY" : "KHRUSHCHEV"}`; $("cpu-name-display").className = "player-name " + (op === "US" ? "us" : "ussr");
  $("cpu-panel-label").textContent = online ? "OPPONENT" : "COMPUTER";
  $("player-zone-label").textContent = `${my} SPHERE OF INFLUENCE`; $("cpu-zone-label").textContent = `${op} SPHERE OF INFLUENCE`;
  $("deck-count").textContent = String(v.deck.length);
  renderCubes("player-cubes", my, b.pool[my]); renderCubes("cpu-cubes", op, b.pool[op]);
  const p = prestige(b);
  $("player-prestige").textContent = String(p[my]); $("cpu-prestige").textContent = String(p[op]);
  $("btn-newgame").textContent = online ? "MENU" : "NEW GAME";
  renderOppHand(v); renderHand(b); renderBattlegrounds(b); renderDefcon(b); renderAction(b); renderLog(v); renderResult(v);
}

function renderNotice(msg: string) {
  $("game-screen").classList.remove("active"); $("intro-screen").classList.add("active");
  const box = $("intro-screen");
  box.querySelectorAll(".notice-screen").forEach((n) => n.remove());
  const n = el("div", "notice-screen", msg);
  const back = el("button", "mode-btn", "Menu"); back.onclick = toMenu; n.append(el("br"), back);
  box.appendChild(n);
}

function renderIntro() {
  $("intro-screen").querySelectorAll(".notice-screen").forEach((n) => n.remove());
  document.querySelectorAll<HTMLElement>("#mode-choice .mode-btn").forEach((b) => b.classList.toggle("on", b.dataset.mode === introMode));
}

function renderOppHand(v: State) {
  const e = $("cpu-hand-display"); e.innerHTML = "";
  v.hands[opp()].forEach(() => { const d = el("div", "cpu-card-back"); d.innerHTML = `<span class="cuba-text">${opp() === "USSR" ? "☭" : "★"}</span>`; e.appendChild(d); });
}

function renderHand(b: State) {
  const e = $("player-hand-display"); e.innerHTML = "";
  const hand = b.hands[me()];
  if (!hand.length) { e.innerHTML = '<div style="font-size:0.75rem;color:var(--ink-soft);font-style:italic;">No cards in hand.</div>'; return; }
  const mine = isMyTurnToPlay() && !sc.zone;
  hand.forEach((id) => {
    const cd = cardData(id); if (!cd) return;
    const d = el("div", `hand-card fadeIn${sc.card === id ? " selected" : ""}${mine ? "" : " disabled"}`);
    if (mine) d.onclick = () => { sc = sc.card === id ? fresh() : { ...fresh(), card: id }; render(); };
    d.innerHTML = `
      <div class="hc-banner ${bannerCls(cd.side)}"><span class="hc-banner-text">${cd.name}</span></div>
      <div class="hc-body">
        <div class="hc-name">${cd.name}</div>
        <div class="hc-badges">
          <span class="command-value">${cd.commandMax}${cd.commandPlus ? "+" : ""}</span>
          <span class="defcon-badge ${cd.defcon}">${defconLetter(cd.defcon)}</span>
          <span style="font-size:0.6rem;color:var(--ink-soft);margin-left:auto;">${cd.side}</span>
        </div>
        <div class="hc-event">${cd.eventDesc}</div>
        ${mine && eventPossible(b, me(), cd) ? '<span class="hc-can-event">✓ Event available</span>' : ""}
      </div>`;
    e.appendChild(d);
  });
}

function renderBattlegrounds(b: State) {
  const zoneEl = (z: Zone) => $(z === "neutral" ? "cards-neutral" : z === me() ? "cards-player" : "cards-cpu");
  (["cards-cpu", "cards-neutral", "cards-player"]).forEach((id) => ($(id).innerHTML = ""));
  const picked = new Set<number>([...sc.place.map((p) => p.bg), ...sc.bgs, ...sc.from.map((p) => p.bg), ...sc.to.map((p) => p.bg), ...(sc.downed !== null ? [sc.downed] : [])]);
  b.bgs.forEach((bg, idx) => {
    const d = el("div", "battleground");
    if (selectable(idx)) { d.classList.add("selectable"); d.onclick = () => clickBG(idx); }
    if (picked.has(idx)) d.classList.add("picked");
    const cd = bg.faceDown ? null : cardData(bg.cardId);
    if (bg.faceDown) {
      d.innerHTML = `<div class="bg-card-facedown">${CUBA_SVG}</div>${cubeStrip(bg)}`;
    } else if (cd) {
      d.innerHTML = `
        <div class="bg-card-inner">
          <div class="bg-card-paper">
            <div class="bg-card-side-banner ${bannerCls(cd.side)}"><span class="bg-card-side-text">${cd.name}</span></div>
            <div class="bg-card-content">
              <div class="bg-card-header">
                <span class="bg-card-name">${cd.name}</span>
                <span class="defcon-badge ${cd.defcon}" title="${cd.defcon} DEFCON">${defconLetter(cd.defcon)}</span>
                <span class="command-value">${cd.commandMax}${cd.commandPlus ? "+" : ""}</span>
              </div>
              <div class="bg-card-photo" style="background:${sideColor(cd.side)};"><span style="font-size:2rem;opacity:0.35;">${cd.side === "US" ? "🦅" : cd.side === "USSR" ? "☭" : "🕊"}</span></div>
              <div class="bg-card-event">${cd.eventDesc.substring(0, 90)}…</div>
              ${cubeStrip(bg)}
            </div>
          </div>
        </div>`;
    }
    zoneEl(bg.zone).appendChild(d);
  });
}

function renderDefcon(b: State) {
  for (const [who, side] of [["player", me()], ["cpu", opp()]] as const) {
    const counts = defconCounts(b, side);
    for (const color of ["orange", "green", "purple"] as const) {
      const e = document.getElementById(`${who}-defcon-${color}`); if (!e) continue;
      e.querySelectorAll(".defcon-pip").forEach((pip, i) => {
        pip.classList.remove("active", "danger");
        if (i < counts[color]) { pip.classList.add("active"); if (counts[color] >= 3) pip.classList.add("danger"); }
      });
    }
  }
}

function setBtn(id: string, label: string | null, fn: (() => void) | null, opts: { disabled?: boolean } = {}) {
  const b = $<HTMLButtonElement>(id);
  if (label === null) { b.style.display = "none"; b.onclick = null; return; }
  b.style.display = "block"; b.textContent = label; b.disabled = opts.disabled ?? !fn; b.onclick = fn;
}

function renderAction(b: State) {
  const v = view(), my = me();
  const desc = $("action-desc"), bidUI = $("bid-ui"), playUI = $("play-ui"), placUI = $("placement-ui");
  placUI.style.display = "none";
  const idle = (text: string) => { desc.textContent = text; setBtn("btn-command", null, null); setBtn("btn-event", null, null); setBtn("btn-cancel", null, null); };
  const wait = () => (online && !(online.joined[0] && online.joined[1]) ? "Waiting for your friend to join…" : null);

  if (v.stage === "bid") {
    const mine = v.bids[my] !== null;
    bidUI.style.display = !mine && canAct() ? "block" : "none"; playUI.style.display = mine || !canAct() ? "block" : "none";
    if (!mine) {
      desc.textContent = "Bid Influence cubes secretly. Highest bid goes first. Both bids are permanently removed from the game.";
      bidValue = Math.min(bidValue, b.pool[my]); $("bid-input").textContent = String(bidValue);
    } else idle(`Your bid is in. Waiting for ${oppMid()}'s bid…`);
    if (!canAct()) idle(wait() ?? "Reconnecting…");
    return;
  }
  bidUI.style.display = "none"; playUI.style.display = "block";
  if (v.stage === "over") { idle(""); return; }
  if (!canAct()) { idle(wait() ?? "Reconnecting…"); return; }

  if (v.stage === "choose" && v.turn !== my) { idle(online ? `Waiting for ${oppMid()} to play…` : "Opponent is playing…"); return; }
  if (v.stage === "react" && v.turn === my) { idle(`${oppName()} may use the Event of "${cardData(v.play!.card)?.name}" before your Command…`); return; }
  if (v.stage === "command" && v.turn !== my) { idle(`${oppName()} is choosing a Command…`); return; }

  const cd = activeCard();
  // --- reaction prompt (and, once chosen, the reacting Event's own picks)
  if (v.stage === "react") {
    if (sc.mode === "event") { renderEventPanel(b, cd!, cancelPick); return; }
    desc.textContent = `${oppName()} plays "${cd?.name}" for Command. You may use its Event first.`;
    setBtn("btn-command", "SKIP — Let them Command", () => dispatch({ t: "react", use: false }));
    setBtn("btn-event", `USE EVENT — ${cd?.name}`, () => startEvent());
    setBtn("btn-cancel", null, null); return;
  }
  // --- your Command, after any reaction
  if (v.stage === "command") {
    desc.textContent = `COMMAND: Set cubes then click a battleground. Max ${Math.min(cd!.commandMax, b.pool[my])} cube(s). You have ${b.pool[my]} remaining.`;
    clampCubes(cd!); showSpinner(`Cubes to place (max ${Math.min(cd!.commandMax, b.pool[my])})`);
    setBtn("btn-command", "✓ Click a battleground to place", null); setBtn("btn-event", null, null); setBtn("btn-cancel", null, null); return;
  }
  // --- choosing a card to play
  if (!sc.card) { idle("Select a card from your hand to play it as a new battleground."); return; }
  if (!sc.zone) {
    desc.textContent = `"${cd!.name}" selected — place it on the table first. Choose a zone:`;
    setBtn("btn-command", "PLACE IN YOUR SPHERE", () => { sc.zone = my; render(); });
    setBtn("btn-event", "PLACE IN NEUTRAL ZONE", () => { sc.zone = "neutral"; render(); });
    setBtn("btn-cancel", "CANCEL", () => { sc = fresh(); render(); }); return;
  }
  const cancelLabel = sc.mode ? "CANCEL" : "CANCEL — return card to hand";
  if (!sc.mode) {
    desc.textContent = `"${cd!.name}" is on the table. Now choose your action:`;
    setBtn("btn-command", "COMMAND — Place Cubes", startCommand);
    const reason = cd!.side === opp() ? "Opponent's card — Command only" : !eventPossible(b, my, cd!) ? "no legal targets" : "";
    setBtn("btn-event", `EVENT — ${cd!.name}${reason ? ` (${reason})` : ""}`, reason ? null : startEvent);
    setBtn("btn-cancel", cancelLabel, () => { sc = fresh(); render(); }); return;
  }
  if (sc.mode === "command") {
    desc.textContent = `COMMAND: Set cubes then click a battleground. Max ${Math.min(cd!.commandMax, b.pool[my])} cube(s). You have ${b.pool[my]} remaining.`;
    clampCubes(cd!); showSpinner(`Cubes to place (max ${Math.min(cd!.commandMax, b.pool[my])})`);
    setBtn("btn-command", "✓ Click a battleground to place", null); setBtn("btn-event", null, null); setBtn("btn-cancel", cancelLabel, cancelPick); return;
  }
  renderEventPanel(b, cd!, cancelPick);
}

/** Back out of what you were picking: during a reaction that returns to the skip/use prompt, otherwise the card goes back to your hand. */
function cancelPick() { sc = fresh(); render(); }

function showSpinner(label: string) {
  $("placement-ui").style.display = "block";
  $("placement-label").textContent = label;
  $("cube-count-display").textContent = String(sc.cubes);
}

function renderEventPanel(b: State, cd: Card, cancel: () => void) {
  const my = me(); const t = cd.eventType;
  const hint = (extra: string) => { $("action-desc").textContent = `EVENT: ${cd.eventDesc} — ${extra}`; };
  setBtn("btn-command", null, null); setBtn("btn-event", null, null); setBtn("btn-cancel", "CANCEL", cancel);
  if (PLACE_KINDS.has(t)) {
    const left = cubeBudget(cd), picked = sc.place.length;
    hint(picked ? `${left} cube(s) left. Click another battleground, or finish.` : "Click a highlighted battleground.");
    clampCubes(cd); showSpinner(`Cubes for this target (${left} remaining)`);
    if (picked) setBtn("btn-command", "FINISH EVENT", () => submitEvent({ place: sc.place }));
    else setBtn("btn-command", "Waiting for battleground click…", null);
    return;
  }
  switch (t) {
    case "move_between_own_and_neutral":
      hint(sc.bgs.length ? "Pick one more, or finish." : "Click up to two highlighted battlegrounds; each moves between your sphere and the neutral zone.");
      if (sc.bgs.length) setBtn("btn-command", "FINISH EVENT", () => submitEvent({ bgs: sc.bgs })); else setBtn("btn-command", "Waiting for battleground click…", null);
      return;
    case "redistribute_own_cubes": {
      if (sc.step === "from") {
        hint(sc.from.length ? `Picked up ${sum(sc.from)}. Pick another source, or go on to place them.` : "Click a battleground to take your cubes from.");
        clampCubes(cd); showSpinner(`Cubes to take (${cubeBudget(cd)} more allowed)`);
        if (sc.from.length) setBtn("btn-command", "NOW PLACE THEM →", () => { sc.step = "to"; sc.cubes = 1; clampCubes(cd); render(); });
        else setBtn("btn-command", "Waiting for battleground click…", null);
      } else {
        const left = sum(sc.from) - sum(sc.to);
        hint(`Place the ${left} cube(s) you picked up on other battlegrounds.`);
        clampCubes(cd);
        if (cd.eventParam.maxTo === 1) $("placement-ui").style.display = "none"; else showSpinner(`Cubes for this target (${left} left to place)`);
        setBtn("btn-command", "Waiting for battleground click…", null);
      }
      return;
    }
    case "move_bg_with_ussr_cubes": {
      if (sc.downed === null) { hint("Click a battleground where you have cubes."); setBtn("btn-command", "Waiting for battleground click…", null); return; }
      hint("Where does it go?");
      const cur = b.bgs[sc.downed].zone;
      const zones = (["US", "USSR", "neutral"] as Zone[]).filter((z) => z !== cur);
      const label = (z: Zone) => (z === "neutral" ? "MOVE TO NEUTRAL ZONE" : `MOVE TO ${z === my ? "YOUR" : "THEIR"} SPHERE`);
      setBtn("btn-command", label(zones[0]), () => submitEvent({ bg: sc.downed!, zone: zones[0] }));
      setBtn("btn-event", label(zones[1]), () => submitEvent({ bg: sc.downed!, zone: zones[1] }));
      return;
    }
    default: hint("Click a highlighted battleground."); setBtn("btn-command", "Waiting for battleground click…", null);
  }
}

function renderLog(v: State) {
  const e = $("game-log");
  const text = v.log.join(" — ");
  if (e.dataset.text === text) return;
  e.dataset.text = text; e.replaceChildren();
  v.log.forEach((m) => { const s = el("span", undefined, m + " — "); e.appendChild(s); });
  e.scrollTop = e.scrollHeight;
}

// ------------------------------------------------------------------ results

function renderResult(v: State) {
  const modal = $("results-modal");
  if (v.stage !== "over" || !v.result || resultsHidden) { modal.classList.remove("open"); return; }
  const r = v.result, my = me(), op = opp();
  let outcome: string, cls: string, detail: string;
  if (r.nuke[my] && r.nuke[op]) { outcome = "MUTUAL ANNIHILATION"; cls = "nuke"; detail = "Both superpowers triggered nuclear war. The world lies in ruins."; }
  else if (r.nuke[my]) { outcome = "NUCLEAR WAR — DEFEAT"; cls = "nuke"; detail = "3+ DEFCON symbols of one colour accumulated in your sphere. You triggered nuclear war and lose."; }
  else if (r.nuke[op]) { outcome = "NUCLEAR WAR — VICTORY"; cls = "win"; detail = `${oppName()}'s miscalculation triggered nuclear war. You win — though the world barely survived.`; }
  else if (r.winner === my) { outcome = "VICTORY"; cls = "win"; detail = `You emerge the dominant superpower with ${r.scores[my]} Prestige to ${r.scores[op]}.`; }
  else if (r.winner === op) { outcome = "DEFEAT"; cls = "lose"; detail = `${oppName()} outmaneuvered you — ${r.scores[op]} to your ${r.scores[my]} Prestige.`; }
  else { outcome = "STALEMATE"; cls = "draw"; detail = `An uneasy equilibrium. Both superpowers end with ${r.scores[my]} Prestige.`; }
  if (r.cubeBonus) detail += ` (${r.cubeBonus === my ? "You" : oppName()} kept more cubes: +1 Prestige.)`;
  $("result-title-text").textContent = outcome; $("result-title-text").className = "result-title " + cls;
  $("result-detail-text").textContent = detail;
  const tbody = $("score-table-body"); tbody.innerHTML = "";
  for (const bg of v.bgs) {
    const cd = cardData(bg.cardId); if (!cd) continue;
    const d = dominator(bg);
    const tr = el("tr"); tr.innerHTML = `<td>${cd.name}${bg.isCuba ? " ★" : ""}</td><td>${d ?? (bg.zone === "neutral" ? "Neutral" : "Tied")}</td><td>${d ? bgPoints(bg) : 0}</td>`;
    tbody.appendChild(tr);
  }
  const again = $("res-again"), change = $("res-change");
  if (online) {
    const o = online;
    again.textContent = o.rematchAsked ? "WAITING FOR FRIEND…" : o.oppRematch ? "ACCEPT REMATCH (sides swap)" : "REMATCH (sides swap)";
    (again as HTMLButtonElement).disabled = o.rematchAsked || !o.present[1 - o.seat];
    change.textContent = "MENU";
    $("res-bgg")?.remove();
    if (o.account) {
      const w = el("span"); w.id = "res-bgg"; w.innerHTML = bggButtonHtml(HUB, o.next?.user, o.play?.logged).replace('class="btn alt"', 'class="action-btn end-turn" style="width:auto;padding:0.5rem 1.5rem;"');
      const b = w.querySelector<HTMLElement>("#o-bgg");
      if (b) b.onclick = async () => {
        const room = o.room;
        const r = await logPlayOnBgg(HUB, o.next?.user, "13minutes", room, BGG_ID, playSummary(o.play, "13 Minutes, played online. Location: Gee's Game Hub."));
        toast(r.message);
        if (r.logged) { if (o.play) o.play.logged = true; render(); } else watchLogged(HUB, "13minutes", room, (i) => { if (online?.room === room) { online.play = i; render(); } });
      };
      if (w.firstElementChild) $("res-hub").before(w);
    }
  } else { again.textContent = "PLAY AGAIN (same side)"; (again as HTMLButtonElement).disabled = false; change.textContent = "CHANGE SIDE"; }
  if (!$("res-close")) {
    const c = el("button", "action-btn end-turn", "VIEW TABLE"); c.id = "res-close"; c.style.cssText = "width:auto;padding:0.5rem 1.5rem;";
    c.onclick = () => { resultsHidden = true; render(); };
    $("res-hub").before(c);
  }
  modal.classList.add("open");
}

// ------------------------------------------------------------------ the bid reveal

const bidSig = (v: State) => (v.lastBids && v.stage !== "bid" ? `${v.round}:${JSON.stringify(v.lastBids)}` : "");
function checkBidOverlay() {
  const v = online ? online.state : local ? view() : null;
  if (!v) return;
  const sig = bidSig(v);
  if (!sig || sig === shownBids) return;
  shownBids = sig;
  const my = me(), op = opp(), b = v.lastBids!;
  let msg = `You bid ${b[my]}. ${oppName()} bid ${b[op]}. `;
  const first = v.turn;
  if (b[my] !== b[op]) msg += first === my ? "You win initiative — you play first this round." : `${oppName()} wins initiative — they play first this round.`;
  else msg += `Tied! Coin flip: ${first === my ? "you play" : `${oppMid()} plays`} first.`;
  $("init-big-text").textContent = "BIDS REVEALED"; $("init-result-text").textContent = msg;
  $("initiative-overlay").classList.add("open"); overlayOpen = true;
}

// ------------------------------------------------------------------ online

function renderOnlineBar() {
  const bar = $("online-bar"); bar.replaceChildren();
  const o = online; if (mode !== "online" || !o) return;
  const link = `${location.origin}${location.pathname}#/g/${o.room}`;
  if (o.status === "replaced") {
    bar.append("You’re now playing this game on another device. ");
    const b = el("button", undefined, "Play here instead"); b.onclick = () => o.net.reconnect(); bar.appendChild(b); return;
  }
  if (o.meta?.cancelled) { bar.textContent = "This game was cancelled after 7 days without a move."; return; }
  if (!(o.joined[0] && o.joined[1])) {
    bar.appendChild(el("b", undefined, "Send this link to a friend to start: "));
    const inp = el("input"); inp.readOnly = true; inp.value = link; inp.onclick = () => inp.select(); bar.appendChild(inp);
    const copy = el("button", undefined, "Copy link");
    copy.onclick = async () => { try { await navigator.clipboard.writeText(link); toast("Link copied"); } catch { inp.select(); } };
    bar.appendChild(copy);
    bar.appendChild(el("div", "msg", "The game is saved: you can close this page and come back to the same link."));
  } else if (o.status !== "open") bar.textContent = "Reconnecting…";
  else bar.textContent = `${oppName()} ${o.present[1 - o.seat] ? "is here" : "is away (they will see their turn when they return)"}`;
  if (o.status === "open") {
    const acct = el("span", "acct");
    if (o.account) {
      acct.append(` · Signed in as ${o.account.name}`);
      if (o.next?.next) { const a = el("a", undefined, ` · Next game (${o.next.count}) →`); a.href = o.next.next.url; acct.appendChild(a); }
    } else {
      if (HUB) { const a = el("a", undefined, " · Sign in"); a.href = signInUrl(HUB, location.href); acct.appendChild(a); }
      const tok = getToken(o.room);
      if (tok) {
        const d = el("button", undefined, "📱 Other device");
        d.onclick = async () => {
          const url = seatLink(location.origin + location.pathname, o.room, tok);
          if (typeof navigator.share === "function") { try { await navigator.share({ title: "13 Minutes: my seat", text: "Private link to continue my game on another device. Do not share with your opponent.", url }); } catch { /* cancelled */ } return; }
          try { await navigator.clipboard.writeText(url); toast("Private seat link copied: open it on your other device"); } catch { prompt("Private link: open it on your other device (do not share it with your opponent)", url); }
        };
        acct.append(" ", d);
      }
    }
    bar.appendChild(acct);
  }
}

function refreshNext(room: string) {
  if (!HUB) return;
  clearTimeout(nextTimer);
  nextTimer = window.setTimeout(async () => {
    if (!online || online.room !== room || !online.account) return;
    const n = await fetchNext(HUB, "13minutes", room);
    if (n && online && online.room === room) { online.next = n; render(); }
    if (online && online.room === room && online.state?.stage === "over") { const pl = await fetchPlay(HUB, "13minutes", room); if (pl && online && online.room === room) { online.play = pl; render(); } }
  }, 700);
}

const randomRoom = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 14).replace(/[^a-z0-9]/g, "x");

function leave() {
  online?.net.close(); online = null; local = null; clearTimeout(nextTimer); clearTimeout(aiTimer);
  sc = fresh(); bidValue = 0; shownBids = ""; overlayOpen = false; resultsHidden = false;
  $("initiative-overlay").classList.remove("open"); $("results-modal").classList.remove("open");
  $("game-log").dataset.text = "";
}
function toMenu() {
  leave(); mode = "intro";
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  render();
}
function startLocal(side: Side) {
  leave(); mode = "ai";
  local = { state: startingState(), me: side };
  render(); aiStep();
}
function startOnline(room: string) {
  leave(); mode = "online";
  const opts = pendingOpts; pendingOpts = undefined;
  const o: Online = {
    room, state: null, seat: 0, status: "connecting", present: [false, false], joined: [false, false], names: [null, null],
    account: null, meta: null, next: null, play: null, full: false, rematchAsked: false, oppRematch: false,
    net: new Net(room, { status: (st) => { o.status = st; render(); }, msg: (m) => onMsg(o, m) }, opts),
  };
  online = o; o.net.connect(); render();
}

function onMsg(o: Online, m: S2C) {
  if (online !== o) return;
  const first = !o.state;
  switch (m.t) {
    case "welcome":
      o.seat = m.seat; o.account = m.account; saveToken(o.room, m.token); o.present = m.present; o.joined = m.joined; o.names = m.names; o.meta = m.meta; o.state = m.state;
      if (first) shownBids = bidSig(m.state); // no pop-up for a bid reveal you already saw
      sc = fresh(); refreshNext(o.room); break;
    case "presence": o.present = m.present; o.joined = m.joined; o.names = m.names; break;
    case "update": o.state = m.state; o.meta = m.meta; sc = fresh(); bidValue = 0; resultsHidden = false; checkBidOverlay(); refreshNext(o.room); break;
    case "reset": o.state = m.state; o.meta = m.meta; o.rematchAsked = false; o.oppRematch = false; sc = fresh(); bidValue = 0; shownBids = ""; resultsHidden = false; break;
    case "cancelled": o.meta = m.meta; break;
    case "rematch": o.oppRematch = true; break;
    case "full": o.full = true; break;
    case "err": toast(m.msg); break;
  }
  render();
}

function route() {
  const m = parseRoomHash(location.hash);
  if (m?.token) { saveToken(m.room, m.token); history.replaceState(null, "", `${location.pathname}${location.search}#/g/${m.room}`); }
  if (m) { if (mode === "online" && online?.room === m.room) return; startOnline(m.room); }
  else if (mode === "online") toMenu();
}

// ------------------------------------------------------------------ wiring

function begin(side: Side | "random") {
  if (introMode === "ai") startLocal(side === "random" ? (Math.random() < 0.5 ? "US" : "USSR") : side);
  else { pendingOpts = { side }; location.hash = `#/g/${randomRoom()}`; }
}

document.querySelectorAll<HTMLElement>("#mode-choice .mode-btn").forEach((b) => (b.onclick = () => { introMode = b.dataset.mode as "ai" | "online"; render(); }));
document.querySelectorAll<HTMLElement>(".side-btn[data-side]").forEach((b) => (b.onclick = () => begin(b.dataset.side as Side | "random")));
document.querySelectorAll<HTMLElement>("[data-bid]").forEach((b) => (b.onclick = () => {
  bidValue = Math.max(0, Math.min(view().pool[me()], bidValue + Number(b.dataset.bid))); $("bid-input").textContent = String(bidValue);
}));
$("confirm-bid-btn").onclick = () => { if (view().stage === "bid") dispatch({ t: "bid", n: bidValue }); };
document.querySelectorAll<HTMLElement>("[data-cubes]").forEach((b) => (b.onclick = () => adjustCubes(Number(b.dataset.cubes))));
$("init-continue-btn").onclick = () => { $("initiative-overlay").classList.remove("open"); overlayOpen = false; render(); aiStep(); };
$("init-continue-btn").style.display = "block";
$("btn-rules").onclick = () => $("rules-modal").classList.add("open");
$("rules-close").onclick = () => $("rules-modal").classList.remove("open");
$("btn-newgame").onclick = () => {
  if (online) { toMenu(); return; }
  if (confirm("Start a new game?")) startLocal(local!.me);
};
$("res-again").onclick = () => {
  if (online) { if (online.rematchAsked) return; online.rematchAsked = true; online.net.send({ t: "rematch" }); render(); }
  else startLocal(local!.me);
};
$("res-change").onclick = () => toMenu();
$("res-hub").onclick = () => { location.href = HUB || "https://games.geeb.us"; };
$<HTMLAnchorElement>("hub-link").href = HUB || "https://games.geeb.us";
window.addEventListener("hashchange", route);
route();
if (mode === "intro") render();
