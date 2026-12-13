import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * The built app may only load its own files: no network access at all.
 * Not applied during development, where Vite needs inline scripts and a
 * websocket to update the page.
 */
const contentSecurityPolicy: Plugin = {
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      injectTo: "head-prepend",
      attrs: {
        "http-equiv": "Content-Security-Policy",
        content:
          "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:",
      },
    },
  ],
};

export default defineConfig({
  plugins: [react(), contentSecurityPolicy],
  // Relative paths, because the built page is opened from disk.
  base: "./",
  // A fixed port, because the saved project belongs to the address: on another
  // port the app would start empty.
  server: { port: 5173, strictPort: true },
  // dist/ holds the packaged Windows app. The target is Electron's own browser.
  build: { outDir: "build", target: "chrome140" },
});
