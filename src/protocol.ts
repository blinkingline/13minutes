import type { Action } from "./engine";
import type { Side, State } from "./engine/types";

export const EXPIRE_MS = 7 * 24 * 3600 * 1000; // a game with no move for 7 days is cancelled

export interface Meta { lastMove: number; cancelled: boolean; expiresAt: number }
/** Names of the signed-in players by seat (null: a guest or an empty seat). */
export type SeatNames = [string | null, string | null];

export type C2S =
  | { t: "hello"; room: string; token?: string; opts?: { side?: Side | "random" } } // opts only matter to whoever creates the room: the creator's side
  | { t: "act"; action: Action }
  | { t: "rematch" };

// `state` is always the viewer's own redacted copy (the other player's hand, the deck and the face-down Cuba card are blanked).
export type S2C =
  | { t: "welcome"; seat: 0 | 1; token: string; state: State; present: [boolean, boolean]; joined: [boolean, boolean]; names: SeatNames; meta: Meta; account: { name: string } | null }
  | { t: "presence"; present: [boolean, boolean]; joined: [boolean, boolean]; names: SeatNames }
  | { t: "update"; state: State; meta: Meta }
  | { t: "reset"; state: State; meta: Meta }
  | { t: "cancelled"; meta: Meta }
  | { t: "rematch"; from: 0 | 1 }
  | { t: "full" }
  | { t: "err"; msg: string };

export const ROOM_RE = /^[a-z0-9]{8,24}$/;
