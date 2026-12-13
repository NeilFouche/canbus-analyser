/// <reference types="vite/client" />

type Theme = "system" | "light" | "dark";

interface Window {
  /** Provided by electron/preload.js. Missing when opened in a browser. */
  desktop?: { setTheme(theme: Theme): void };
}
