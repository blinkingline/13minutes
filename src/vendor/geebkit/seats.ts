// Server-side helpers shared by every two-seat game server: who is connecting (account or guest), which seat they get,
// and reporting the game to the hub.
import type { IncomingMessage } from 'node:http';
import { SessionUser, userFromCookieHeader } from './session';
import { GameEvent, eventSender } from './hub-client';

/** Optional geeb.us accounts. `secret` verifies the shared cookie; events go to the hub when hubUrl+eventKey are set (or `send` is injected). */
export interface GeebOpts { secret: string; hubUrl?: string; eventKey?: string; publicUrl?: string; send?: (e: GameEvent) => void }

/** Account settings from the environment; undefined (accounts off) when GEEB_SESSION_SECRET is not set. */
export function geebFromEnv(env: Record<string, string | undefined> = process.env): GeebOpts | undefined {
  const secret = env.GEEB_SESSION_SECRET;
  return secret ? { secret, hubUrl: env.HUB_URL, eventKey: env.GEEB_EVENT_KEY, publicUrl: env.PUBLIC_URL } : undefined;
}

/** The signed-in account behind a websocket upgrade, or null. Only same-origin pages count: another geeb.us site must not be able to open a socket as you. */
export function accountFor(geeb: GeebOpts | undefined, req: IncomingMessage, now = Date.now()): SessionUser | null {
  if (!geeb) return null;
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) return null; } catch { return null; } }
  return userFromCookieHeader(geeb.secret, req.headers.cookie, now);
}

export interface SeatLike { token: string; user: SessionUser | null; ws: { close(code?: number, reason?: string): void } | null }

/** Which seat does this connection get? The account's own seat first, then the seat its token belongs to; null means a new seat is needed. An older socket on that seat is closed (code 4000). */
export function pickSeat(seats: (SeatLike | null)[], acct: SessionUser | null, token: unknown): number | null {
  let i = acct ? seats.findIndex((x) => x?.user?.sub === acct.sub) : -1;
  if (i < 0 && typeof token === 'string') i = seats.findIndex((x) => x && x.token === token);
  if (i >= 0) { try { seats[i]!.ws?.close(4000, 'replaced'); } catch { /* already gone */ } }
  return i >= 0 ? i : null;
}

/** Signing in on a guest seat claims it for the account (an account never holds both seats). */
export function bindAccount(seats: (SeatLike | null)[], seat: number, acct: SessionUser | null) {
  if (acct && seats[seat] && !seats[seat]!.user && !seats.some((x) => x?.user?.sub === acct.sub)) seats[seat]!.user = acct;
}

export interface ReportRoom { id: string; lastMove: number; cancelled: boolean; over: boolean; seats: ({ user: SessionUser | null } | null)[]; turns: () => number[]; result?: () => { winners: number[]; scores?: number[] } }

/** Returns a function that tells the hub where a room stands; a no-op when accounts are off or nobody in the room is signed in. */
export function makeReporter(geeb: GeebOpts | undefined, game: string, title: string): (r: ReportRoom) => void {
  const sendEvent = geeb?.send ?? (geeb?.hubUrl && geeb.eventKey ? eventSender(geeb.hubUrl, geeb.eventKey) : null);
  return (r) => {
    if (!sendEvent || !r.seats.some((s) => s?.user)) return;
    const both = !!r.seats[0] && !!r.seats[1];
    const status = r.cancelled ? 'cancelled' : !both ? 'waiting' : r.over ? 'over' : 'active';
    let result: GameEvent['result']; // never let a bug in a game's result code break play
    if (status === 'over' && r.result) { try { result = r.result(); } catch (e) { console.error('result failed:', (e as Error).message); } }
    sendEvent({ game, room: r.id, title, url: `${geeb?.publicUrl ?? ''}/#/g/${r.id}`, status, lastMove: r.lastMove, turns: status === 'active' ? r.turns() : [], ...(result ? { result } : {}),
      players: r.seats.map((s) => (s?.user ? { sub: s.user.sub, name: s.user.name } : null)) });
  };
}
