/**
 * Crumb palette. These are the only colours the app may use.
 * Keep in sync with web/src/app/globals.css and src/lib/theme.ts.
 * No gradients.
 *
 * The token names (primary, card, muted-foreground, border, ...) follow
 * React Native Reusables so its components work without edits.
 */
const crumb = {
  background: "#FBF7F0",
  card: "#FFFFFF",
  text: "#2B1D14",
  muted: "#7A6A5D",
  accent: "#C2522D",
  success: "#5B7F5A",
  warning: "#C98A1B",
};

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,jsx,ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        background: crumb.background,
        foreground: crumb.text,
        card: { DEFAULT: crumb.card, foreground: crumb.text },
        popover: { DEFAULT: crumb.card, foreground: crumb.text },
        primary: { DEFAULT: crumb.accent, foreground: crumb.card },
        secondary: { DEFAULT: crumb.background, foreground: crumb.text },
        muted: { DEFAULT: crumb.background, foreground: crumb.muted },
        accent: { DEFAULT: crumb.accent, foreground: crumb.card },
        destructive: { DEFAULT: crumb.accent, foreground: crumb.card },
        success: { DEFAULT: crumb.success, foreground: crumb.card },
        warning: { DEFAULT: crumb.warning, foreground: crumb.card },
        // Borders are the muted colour at low opacity, not a new colour.
        border: "rgba(122, 106, 93, 0.18)",
        input: "rgba(122, 106, 93, 0.28)",
        ring: crumb.accent,
      },
      fontFamily: {
        // React Native needs one family name per weight.
        display: ["Fraunces_600SemiBold"],
        "display-regular": ["Fraunces_400Regular"],
        sans: ["Manrope_400Regular"],
        "sans-medium": ["Manrope_500Medium"],
        "sans-semibold": ["Manrope_600SemiBold"],
        "sans-bold": ["Manrope_700Bold"],
      },
    },
  },
  plugins: [],
};
