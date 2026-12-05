// Colours taken from the "Spending Tracker App Screens" mockups.
export const colors = {
  primary: "#1B66CC",
  primaryDark: "#124C9C",
  text: "#0F2742",
  muted: "#51657D",
  subtle: "#A9B6C6",
  border: "#D6E6F7",
  soft: "#F0F6FD",
  softer: "#F5F7FA",
  highlight: "#E8F2FF",
  white: "#FFFFFF",
  warning: "#A34A06",
  warningBg: "#FFF1E5",
  danger: "#B3261E",
  expense: "#C62828", // money out (spending)
  income: "#1E7D4F", // money in
  dangerBg: "#FDECEA",
  success: "#1E7D4F",
  successBg: "#E7F6EE",
} as const;

export const radius = { sm: 9, md: 12, lg: 16, pill: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 } as const;
