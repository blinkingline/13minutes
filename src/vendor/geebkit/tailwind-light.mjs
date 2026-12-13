// Flips Tailwind's dark-UI palettes to light ones so a game written for a dark theme (bg-slate-900, text-sky-100, ...) takes on the shared light look
// without editing every class: slate-900 becomes a pale background, slate-100 becomes ink, amber-200 becomes a dark amber, and so on.
// Usage in tailwind.config.js:  import { lightColors } from './vendor/geebkit/tailwind-light.mjs';  theme: { extend: { colors: lightColors } }
import colors from 'tailwindcss/colors.js';

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const flip = (p) => Object.fromEntries(STEPS.map((s, i) => [s, p[STEPS[STEPS.length - 1 - i]]]));

export const lightColors = {
  // neutrals follow the geeb.us tokens (ink on cream) instead of a mechanical flip
  slate: { 50: '#26332b', 100: '#26332b', 200: '#33423a', 300: '#46554c', 400: '#5b6860', 500: '#7b867d', 600: '#a8b2a6', 700: '#cfd6c6', 800: '#fbf6e9', 900: '#eef0e0', 950: '#e3ead3' },
  gray: flip(colors.gray), zinc: flip(colors.zinc), neutral: flip(colors.neutral), stone: flip(colors.stone),
  red: flip(colors.red), orange: flip(colors.orange), amber: flip(colors.amber), yellow: flip(colors.yellow),
  lime: flip(colors.lime), green: flip(colors.green), emerald: flip(colors.emerald), teal: flip(colors.teal),
  cyan: flip(colors.cyan), sky: flip(colors.sky), blue: flip(colors.blue), indigo: flip(colors.indigo),
  violet: flip(colors.violet), purple: flip(colors.purple), fuchsia: flip(colors.fuchsia), pink: flip(colors.pink), rose: flip(colors.rose),
};
