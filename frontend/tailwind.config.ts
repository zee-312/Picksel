import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-sans)", "Inter", "-apple-system", "BlinkMacSystemFont", "sans-serif"],
        serif: ["var(--font-serif)", "Georgia", "Cambria", "serif"],
        mono: ["var(--font-mono)", "Consolas", "ui-monospace", "monospace"],
      },
      colors: {
        paper: {
          50: "#FFFFFF",
          100: "#F4F1EA",
          200: "#E8E3D8",
          300: "#DDD8CE",
        },
        darkroom: {
          950: "#11100F",
          900: "#141312",
          850: "#181715",
          800: "#1B1A18",
          750: "#22201D",
          700: "#292724",
          600: "#3A3631",
        },
        vermilion: {
          500: "#E05A34",
          600: "#D94B26",
          700: "#BF3D1B",
        },
        sage: {
          400: "#6CC39B",
          600: "#1D7A56",
        },
      },
    },
  },
  plugins: [],
};

export default config;
