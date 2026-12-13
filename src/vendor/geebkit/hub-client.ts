// Game servers report game state to the hub so each signed-in player gets one list of "your games" and a turn queue.
export type GameStatus = 'waiting' | 'active' | 'over' | 'cancelled';
export interface GamePlayer { sub: string; name: string }
export interface GameEvent {
  game: string;            // short id of the game, e.g. 'wspocket'
  room: string;
  title: string;           // display name, e.g. 'Wingspan Pocket'
  url: string;             // where to open this exact game
  status: GameStatus;
  lastMove: number;
  players: (GamePlayer | null)[]; // indexed by seat; null = guest or empty seat
  turns: number[];         // seats that need to act now (both during simultaneous phases); empty when nobody does
  result?: { winners: number[]; scores?: number[] }; // once the game is over: winning seat(s) (both on a tie) and final scores by seat
}

/** Fire-and-forget sender. Failures are logged, never thrown: the hub being down must not affect play. */
export function eventSender(hubUrl: string, key: string, fetchImpl: typeof fetch = fetch): (e: GameEvent) => void {
  const url = hubUrl.replace(/\/$/, '') + '/api/events';
  return (e) => {
    fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-geeb-key': key }, body: JSON.stringify(e), signal: AbortSignal.timeout(4000) })
      .catch((err) => console.error('hub event failed:', (err as Error).message));
  };
}
