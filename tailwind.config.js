/* FILE: tailwind.config.js */
/* ROLE: Defines the portal's public-service colours, typefaces, spacing and corner sizes. */
/* USED BY: npm run css:build and npm run css:watch. */

module.exports = {
  content: ["./views/**/*.ejs", "./public/**/*.js"],
  theme: {
    extend: {
      colors: {
        navy: { 900: "#0A2A4D", 700: "#123F73", 600: "#1A4F8B" },
        saffron: { 600: "#C2570C" },
        govgreen: { 700: "#1B6B3A" },
        govred: { 700: "#B3261E" },
        amber: { 100: "#FFF4CE", 900: "#5C4400" },
        blue: { 50: "#EAF1F8" },
        gba: { 700: "#123F73", 800: "#1A4F8B" },
        page: "#F3F5F8",
        rule: "#C5CED9",
        ink: "#1A1A1A",
        muted: "#4B5563",
        focus: "#FFBF47"
      },
      fontFamily: {
        sans: ["Noto Sans", "Noto Sans Kannada", "Segoe UI", "Arial", "sans-serif"],
        serif: ["Noto Serif", "Georgia", "serif"]
      },
      borderRadius: {
        DEFAULT: "3px",
        md: "4px",
        lg: "4px",
        xl: "4px",
        "2xl": "4px",
        full: "4px"
      },
      maxWidth: { form: "440px", content: "1120px" }
    }
  },
  plugins: []
};
