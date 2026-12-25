"use client";
import { Icon } from "./icons";

/** Runs before the first paint so a dark page never flashes white. */
export const THEME_SCRIPT = `try{if(localStorage.getItem("theme")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}`;
export const ThemeButton = () => <button type="button" className="icon" aria-label="Switch between light and dark" title="Switch between light and dark" onClick={() => {
  const root = document.documentElement, dark = root.dataset.theme !== "dark";
  if (dark) root.dataset.theme = "dark"; else delete root.dataset.theme;
  try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch { /* private browsing: the choice lasts for this page only */ }
}}><Icon name="sun" /></button>;
