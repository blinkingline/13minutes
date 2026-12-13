# CLAUDE.md — 13 Minutes: The Cuban Missile Crisis (13mins.geeb.us)

Fan web adaptation of 13 Minutes (Daniel Skjold Pedersen & Asger Harding Granerud). Play the computer, or play a friend by invite link.
TypeScript/Vite client (vanilla DOM, no framework) + Node WebSocket server. Repo: blinkingline/13minutes (branch `master`).

## Layout
- `src/engine/` — the rules as a pure state machine (`rules.ts`: `apply(state, side, action)`; throws `RuleError`), cards (`cards.ts`), types. Shared by the client, the server and the AI. Dice/shuffles take a `rand` argument; the server uses crypto randomness.
- `src/ai.ts` — the computer: one-move lookahead on `redactFor(state, side)` (it sees only what a player sees), with an evaluation that scores Prestige, cubes in supply and DEFCON risk (3 symbols of a colour in your sphere = nuclear war).
- `src/main.ts` — UI. Clicks build up a local "scratch" (`sc`); a complete choice is sent as one `Action`. Local game: `apply` in the browser, AI answers on a timer. Online: `net.send({t:"act"})`; the server's `update` replaces the state.
- `src/protocol.ts`, `src/net.ts` — wire protocol and reconnecting WebSocket client (token in localStorage `tm-token-<room>`).
- `server/` — authoritative game server: one JSON file per room, token-bound seats optionally bound to hub accounts, 7-day no-move cancel, hub reporting (game id `13minutes`). Port 8794.
- `src/vendor/geebkit/` — shared kit, synced from `../geebkit/sync.sh` (don't edit here).
- Old single-file version: see git history (`13minutes.html`). `13M_Cards.pdf`, `card_back.svg` are reference material.

## Rules as implemented (the choices worth knowing)
- Turn = one `play` action: own/UN card → Command (`bg`,`n`) or Event (`picks`) in one go. The opponent's card played for Command is two steps: `play` (commits the card) → the other player `react` (use its Event or skip; skipped automatically if they have no legal Event) → `command`.
- Hidden: other hand, deck, face-down Cuba card (`cardId: ""`), the other player's bid (`-1`) until both have bid. Cuba is never named in the public log.
- Events don't move battlegrounds unless the card says so; Commands move the card one step toward the player. Event limits come from `eventParam` in `cards.ts` (U Thant: one destination, `maxTo: 1`).
- Game end: deck empty, both hands ≤ 1 after a full round → Aftermath (Cuba flips, last cards join their owners' spheres, +1 Prestige for more cubes left, nuclear war check).
- Result for the hub: winner = seat, mutual annihilation/tie = no winners.

## Commands
`npm test` (rules + AI self-play + server over real sockets), `npm run build` (client + server bundle), `npm run dev` (client; run `npm run dev:server` for `/ws`).

## Deploy
`./deploy.sh 13minutes` from the workspace root (VPS clone `/var/www/html/13minutes`: `git reset --hard origin/master && npm ci && npm run build`, then restart `13minutes.service`). First-time setup: `deploy/13minutes.service` → `/etc/systemd/system/`, `mkdir /home/gee/13minutes-data`, nginx vhost per `deploy/nginx.conf.snippet`.
