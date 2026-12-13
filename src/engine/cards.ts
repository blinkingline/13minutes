import type { Card } from "./types";

// All 13 cards. The events are implemented in rules.ts (by eventType).
export const CARDS: Card[] =
[
  // === US CARDS ===
  {
    id:'wave_smile', name:'Wave & Smile', side:'US',
    commandMax:3, commandPlus:false, defcon:'purple',
    eventDesc:'Place up to 2 Influence cubes on up to two battlegrounds.',
    flavour:"Sticking to Kennedy's existing presidential schedule allowed the US administration to prepare ahead",
    eventType:'spread_cubes', eventParam:{maxCubes:2, maxTargets:2},
  },
  {
    id:'excomm', name:'EXCOMM', side:'US',
    commandMax:3, commandPlus:false, defcon:'green',
    eventDesc:'Place up to 4 Influence cubes on up to four battlegrounds where YOU currently have no Influence cubes.',
    flavour:'Establishing the Executive Committee working group immediately created momentum',
    eventType:'place_on_empty_self', eventParam:{maxCubes:4, maxTargets:4},
  },
  {
    id:'u2_photos', name:'U-2 Photographs', side:'US',
    commandMax:2, commandPlus:false, defcon:'purple',
    eventDesc:'Place up to 1 cube on a battleground AND move that battleground one step toward your sphere.',
    flavour:'Revealing evidence of the Cuban missile sites at an opportune moment would hand the initiative to the US',
    eventType:'place_and_move_toward', eventParam:{maxCubes:1},
  },
  {
    id:'quarantine', name:'Quarantine', side:'US',
    commandMax:2, commandPlus:true, defcon:'orange',
    eventDesc:'Place up to 3 Influence cubes on up to two battlegrounds where the OPPONENT currently has Influence cubes.',
    flavour:'A naval blockade of Cuba was a limited, but decisive, response, and an opportunity to buy time.',
    eventType:'place_on_opponent_held', eventParam:{maxCubes:3, maxTargets:2},
  },
  {
    id:'public_protests', name:'Public Protests', side:'US',
    commandMax:1, commandPlus:false, defcon:'purple',
    eventDesc:'Move up to two battlegrounds between your sphere and the neutral zone (any mix).',
    flavour:'In several NATO countries people demonstrated for a non-military solution to the crisis.',
    eventType:'move_between_own_and_neutral', eventParam:{maxTargets:2},
  },
  // === USSR CARDS ===
  {
    id:'strategic_balance', name:'Strategic Balance', side:'USSR',
    commandMax:3, commandPlus:true, defcon:'orange',
    eventDesc:'Place up to 2 Influence cubes on up to two battlegrounds. Those battlegrounds do NOT move toward the USSR sphere.',
    flavour:'Nuclear missiles in Cuba would restore the strategic balance.',
    eventType:'place_no_push_toward_self', eventParam:{maxCubes:2, maxTargets:2},
  },
  {
    id:'moscow_brain', name:'Moscow is our Brain', side:'USSR',
    commandMax:3, commandPlus:false, defcon:'green',
    eventDesc:'Place up to 4 Influence cubes on up to two battlegrounds where the USSR player currently has NO Influence cubes.',
    flavour:'The USSR maintained a strong military and political control of Cuba throughout the crisis',
    eventType:'place_on_empty_self', eventParam:{maxCubes:4, maxTargets:2},
  },
  {
    id:'mrbms', name:'MRBMs & IRBMs', side:'USSR',
    commandMax:2, commandPlus:true, defcon:'orange',
    eventDesc:'Remove up to 4 USSR Influence cubes from up to two battlegrounds, then place them on other battlegrounds.',
    flavour:'The medium and intermediate-range missiles in Cuba could reach all major US cities',
    eventType:'redistribute_own_cubes', eventParam:{maxCubes:4, maxFrom:2},
  },
  {
    id:'u2_downed', name:'U-2 Downed', side:'USSR',
    commandMax:2, commandPlus:false, defcon:'purple',
    eventDesc:'Move one battleground where the USSR player has Influence cubes to any zone.',
    flavour:'The USSR responded to continued reconnaissance overflights by shooting down a U-2 aircraft over Cuba',
    eventType:'move_bg_with_ussr_cubes', eventParam:{},
  },
  {
    id:'fidel', name:'Fidel Castro', side:'USSR',
    commandMax:1, commandPlus:false, defcon:'green',
    eventDesc:'Place up to 3 Influence cubes on battlegrounds where the USSR player currently has Influence cubes.',
    flavour:'While initially opposed to the idea of nuclear missiles in Cuba, Fidel supported Khrushchev.',
    eventType:'place_on_self_held', eventParam:{maxCubes:3, maxTargets:99},
  },
  // === UN / NEUTRAL CARDS ===
  {
    id:'containment', name:'Containment', side:'UN',
    commandMax:2, commandPlus:true, defcon:'orange',
    eventDesc:'Place up to 3 Influence cubes on a single battleground where YOU currently have Influence cubes.',
    flavour:'Containment policy was a strategy of isolating the opponent and leaving them few allies and options.',
    eventType:'place_on_self_held', eventParam:{maxCubes:3, maxTargets:1},
  },
  {
    id:'to_brink', name:'To the Brink', side:'UN',
    commandMax:1, commandPlus:true, defcon:'orange',
    eventDesc:"Move one battleground from either player's sphere of influence to the other player's sphere.",
    flavour:'The chances of something going terribly wrong increased exponentially during mutual escalation.',
    eventType:'swap_battleground', eventParam:{},
  },
  {
    id:'u_thant', name:'U Thant', side:'UN',
    commandMax:1, commandPlus:false, defcon:'green',
    eventDesc:'Remove up to 2 of YOUR own Influence cubes from up to two battlegrounds, then place them on one other battleground.',
    flavour:'UN Secretary General U Thant served as an intermediary at various times during the crisis',
    eventType:'redistribute_own_cubes', eventParam:{maxCubes:2, maxFrom:2, maxTo:1},
  },
];

const BY_ID = new Map(CARDS.map((c) => [c.id, c]));
export const cardData = (id: string): Card | null => BY_ID.get(id) ?? null;
