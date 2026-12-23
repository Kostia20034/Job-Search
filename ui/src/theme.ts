/*
 * Light or dark
 *
 * In plain words: switches the colors of the website and remembers the choice.
 */

// Light or dark look: the user's choice, else the system's.
// index.html applies it before the page draws (no flash).
export type ThemeChoice = "system" | "light" | "dark";

const dark = window.matchMedia("(prefers-color-scheme: dark)");

// What the user chose; "system" follows the computer
export const themeChoice = (): ThemeChoice =>
  (localStorage.getItem("theme") as ThemeChoice | null) ?? "system";

// Changes the colors now
export function applyTheme(choice: ThemeChoice = themeChoice()) {
  const value = choice === "system" ? (dark.matches ? "dark" : "light") : choice;
  document.documentElement.dataset.theme = value;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", value === "dark" ? "#0a0f1c" : "#f5f2ec");
  return value;
}

// Remembers a new choice and applies it
export function setTheme(choice: ThemeChoice) {
  if (choice === "system") localStorage.removeItem("theme");
  else localStorage.setItem("theme", choice);
  return applyTheme(choice);
}

// Follow the system while the user has not chosen
dark.addEventListener("change", () => {
  if (themeChoice() === "system") applyTheme();
});
