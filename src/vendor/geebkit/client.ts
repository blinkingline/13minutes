// Browser-side helpers shared by the games: seat-transfer links, "sign in" link, and the "Next game" lookup. No dependencies.
export interface HubUser { name: string; bgg?: string | null; bggLogin?: boolean /* a BGG password is saved on the hub, so logging is one click */ }
export interface NextInfo { user?: HubUser | null; count: number; next: { title: string; url: string; opponent: string } | null }

export const ROOM_HASH = /^#\/g\/([a-z0-9]{8,24})(?:\/s\/([a-f0-9]{32}))?$/;
/** `#/g/<room>` or `#/g/<room>/s/<seat token>` (a private link that moves your seat to this browser). */
export function parseRoomHash(hash: string): { room: string; token?: string } | null {
  const m = hash.match(ROOM_HASH); return m ? { room: m[1], token: m[2] } : null;
}
export const seatLink = (base: string, room: string, token: string) => `${base}#/g/${room}/s/${token}`;
export const signInUrl = (hub: string, returnTo: string) => `${hub.replace(/\/$/, '')}/auth/login?return=${encodeURIComponent(returnTo)}`;

/** Ask the hub which other game is waiting on this player. Resolves null when the hub is unreachable or the player is not signed in. */
export async function fetchNext(hub: string, game: string, room: string): Promise<NextInfo | null> {
  try {
    const r = await fetch(`${hub.replace(/\/$/, '')}/api/next?exclude=${encodeURIComponent(game + '|' + room)}`, { credentials: 'include' });
    return r.ok ? ((await r.json()) as NextInfo) : null;
  } catch { return null; }
}

/** Who is signed in on the hub (shared cookie), for games that do not hold an online room, e.g. solo play. Null when signed out or the hub is unreachable. */
export async function fetchMe(hub: string): Promise<HubUser | null> {
  try {
    const r = await fetch(`${hub.replace(/\/$/, '')}/api/me`, { credentials: 'include' });
    return r.ok ? ((await r.json()) as { user: HubUser | null }).user : null;
  } catch { return null; }
}

/** What the hub knows about a finished game, for logging it on BGG. */
export interface PlayInfo { logged: boolean | null; title: string; over: boolean; date: number; location: string; players: { name: string; bgg: string | null; you: boolean; won: boolean; score: number | null }[] }
export async function fetchPlay(hub: string, game: string, room: string): Promise<PlayInfo | null> {
  try {
    const r = await fetch(`${hub.replace(/\/$/, '')}/api/play?game=${encodeURIComponent(game)}&room=${encodeURIComponent(room)}`, { credentials: 'include' });
    return r.ok ? ((await r.json()) as PlayInfo) : null;
  } catch { return null; }
}
/** A plain-text record of the play, ready to paste into BGG's comments. */
export function playSummary(info: PlayInfo | null, fallback: string): string {
  if (!info || !info.over) return fallback;
  const who = (p: PlayInfo['players'][number]) => `${p.name}${p.bgg ? ` (BGG: ${p.bgg})` : ''}${p.score !== null ? `, ${p.score} points` : ''}${p.won ? ', WON' : ''}`;
  return `${info.title}, played online. Location: ${info.location}.\n${info.players.map((p) => `- ${who(p)}`).join('\n')}`;
}

/** After the player opens BGG's form, check the hub every 15 seconds (up to 10 minutes) for the play to show up on their BGG account, then call back once with the fresh record. */
const watching = new Map<string, number>();
export function watchLogged(hub: string, game: string, room: string, onLogged: (info: PlayInfo) => void) {
  const key = `${game}|${room}`; if (watching.has(key)) return;
  let tries = 0;
  const id = window.setInterval(async () => {
    const info = await fetchPlay(hub, game, room);
    if (info?.logged) { clearInterval(id); watching.delete(key); onLogged(info); }
    else if (++tries >= 40) { clearInterval(id); watching.delete(key); }
  }, 15000);
  watching.set(key, id);
}

// ---- BoardGameGeek ----
// BGG has no public API for writing plays, so logging stays in BGG's own form: we open it for the right game and put a short summary on the clipboard.
export const bggLogUrl = (objectId: number) => `https://boardgamegeek.com/geekplay.php?action=new&objecttype=thing&objectid=${objectId}`;
export const bggProfileUrl = (username: string) => `https://boardgamegeek.com/user/${encodeURIComponent(username)}`;
/** Opens BGG's "log a play" form for a game in a new tab and copies `summary` (to paste into the comments). Call from a click handler. Resolves true if the copy worked. */
export async function logOnBgg(objectId: number, summary: string): Promise<boolean> {
  const copy = navigator.clipboard?.writeText(summary); // start both inside the click, so neither is blocked
  window.open(bggLogUrl(objectId), '_blank', 'noopener');
  try { await copy; return !!copy; } catch { return false; }
}
/** The button's click: with a saved BGG password the hub records the play itself; otherwise (or if that fails) BGG's form opens with the summary copied.
 *  Returns the message to show and whether the play is now logged. Call from a click handler. */
export async function logPlayOnBgg(hub: string, user: HubUser | null | undefined, game: string, room: string, objectId: number, summary: string, solo = false): Promise<{ message: string; logged: boolean }> {
  if (hub && user?.bggLogin) {
    try {
      const r = await fetch(`${hub.replace(/\/$/, '')}/api/bgg/log`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(solo ? { game, solo: room } : { game, room }) });
      if (r.ok) return { message: 'Logged on BGG ✓', logged: true };
      const err = ((await r.json().catch(() => ({}))) as { error?: string }).error;
      const copied = await logOnBgg(objectId, summary);
      return { message: `${err ?? 'Could not log it automatically.'} ${copied ? 'The BGG form is open with a summary copied.' : 'The BGG form is open.'}`, logged: false };
    } catch { /* fall through to the form */ }
  }
  const copied = await logOnBgg(objectId, summary);
  return { message: copied ? 'Summary copied: paste it into the BGG comments' : 'Opened the BGG log form', logged: false };
}
/** The "Log on BGG" control for a finished game: a button when the player has set a BGG username, otherwise a hint pointing at their profile. */
export function bggButtonHtml(hub: string, user: HubUser | null | undefined, logged?: boolean | null): string {
  if (!user) return '';
  if (user.bgg && logged) return '<button class="btn alt" disabled>Logged on BGG ✓</button>';
  return user.bgg ? `<button class="btn alt" id="o-bgg">${user.bggLogin ? 'Log to BGG' : 'Log on BGG'}</button>`
    : hub ? `<a class="btn alt" id="o-bgg-setup" href="${hub.replace(/\/$/, '')}/#profile" target="_blank" rel="noopener">Set your BGG name to log plays</a>` : '';
}

/** Solo games (no server of their own): tell the hub a run just ended, so a signed-in player gets the result by email. Call once per finished game; does nothing for guests. */
export function reportSolo(hub: string, r: { game: string; outcome: 'won' | 'lost' | 'finished'; score?: number; detail?: string; id?: string }): string {
  if (!hub) return '';
  const id = r.id ?? Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  try {
    void fetch(`${hub.replace(/\/$/, '')}/api/solo`, { method: 'POST', credentials: 'include', keepalive: true, headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ ...r, id }) }).catch(() => { /* hub down or signed out */ });
  } catch { /* never affects play */ }
  return id;
}

/** Puts a "Log to BGG" control for a finished solo game into `host` (once the hub says who is signed in). `id` is the one reportSolo returned. Nothing appears for guests. */
export async function mountSoloBgg(host: HTMLElement, o: { hub: string; game: string; id: string; objectId: number; summary: string }): Promise<void> {
  host.textContent = '';
  if (!o.hub || !o.id) return;
  const user = await fetchMe(o.hub); if (!user) return;
  let logged = false, note = '';
  const draw = () => {
    host.innerHTML = bggButtonHtml(o.hub, user, logged) + (note ? ` <span class="sub">${note.replace(/[<>&]/g, ' ')}</span>` : '');
    const b = host.querySelector<HTMLElement>('#o-bgg');
    if (b) b.onclick = async () => { const r = await logPlayOnBgg(o.hub, user, o.game, o.id, o.objectId, o.summary, true); logged = r.logged; note = logged ? '' : r.message; draw(); };
  };
  draw();
}
