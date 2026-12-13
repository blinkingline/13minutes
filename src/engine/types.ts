export type Side = "US" | "USSR";
export type Zone = Side | "neutral";
export type Defcon = "orange" | "green" | "purple";
export type EventType =
  | "spread_cubes" | "place_on_empty_self" | "place_and_move_toward" | "place_on_opponent_held"
  | "move_between_own_and_neutral" | "place_no_push_toward_self" | "redistribute_own_cubes"
  | "move_bg_with_ussr_cubes" | "place_on_self_held" | "swap_battleground";

export interface Card {
  id: string; name: string; side: Side | "UN";
  commandMax: number; commandPlus: boolean; defcon: Defcon;
  eventDesc: string; flavour: string;
  eventType: EventType;
  eventParam: { maxCubes?: number; maxTargets?: number; maxFrom?: number; maxTo?: number };
}

/** A card on the table. cardId is "" for the face-down Cuba card as seen by a player (it is hidden until the Aftermath). */
export interface BG { cardId: string; zone: Zone; cubes: Record<Side, number>; faceDown: boolean; isCuba: boolean }

/** bid: both players bid in secret · choose: the player whose turn it is plays a card · react: the other player may use the Event of the opponent's card played for Command · command: place the Command cubes · over */
export type Stage = "bid" | "choose" | "react" | "command" | "over";

export interface Result {
  /** null: mutual annihilation, or a tie */
  winner: Side | null;
  nuke: Record<Side, boolean>;
  scores: Record<Side, number>;
  /** the player who had more cubes left (+1 Prestige), if any */
  cubeBonus: Side | null;
}

export interface State {
  stage: Stage;
  round: number;
  /** turns taken this round (a round is one turn each) */
  turns: number;
  turn: Side | null;
  deck: string[];
  hands: Record<Side, string[]>;
  bgs: BG[];
  /** Influence cubes left in each player's supply */
  pool: Record<Side, number>;
  /** secret bids for this round; a viewer sees -1 for the other player's bid once placed */
  bids: Record<Side, number | null>;
  lastBids: Record<Side, number> | null;
  /** the card currently being played (it is already on the table as bgs[bg]) */
  play: { card: string; bg: number } | null;
  log: string[];
  result: Result | null;
  /** online games: which side each seat plays (set by the server) */
  sides?: [Side, Side];
}

export const SIDES: Side[] = ["US", "USSR"];
export const otherSide = (s: Side): Side => (s === "US" ? "USSR" : "US");
export const TOTAL_CUBES = 13;
