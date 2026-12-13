export * from "./types";
export * from "./rules";
export { CARDS, cardData } from "./cards";
import { CARDS } from "./cards";
import { newGame as ng, Rand } from "./rules";
export const startingState = (rand: Rand = Math.random) => ng(rand, CARDS.map((c) => c.id));
