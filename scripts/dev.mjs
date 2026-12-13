// Development: start Vite, then open Electron on it. Saved changes in src/
// show up in the open window immediately. Closing the window stops both.
import { spawn } from 'node:child_process';
import electron from 'electron';
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * Electron uses X11 in WSL by default. A maximised X11 window is then shifted by
 * the width of its shadow, which puts the close button off the screen. Wayland
 * maximises correctly, but GNOME's default there is a close button only. So give
 * this app its own desktop settings with all three buttons. The Windows app is
 * not affected by any of this.
 */
function wslWindow() {
  if (!process.env.WSL_DISTRO_NAME || !process.env.WAYLAND_DISPLAY) return { args: [], env: {} };
  const config = path.resolve('node_modules/.cache/wsl-config');
  const settings = path.join(config, 'glib-2.0/settings');
  mkdirSync(settings, { recursive: true });
  writeFileSync(
    path.join(settings, 'keyfile'),
    "[org/gnome/desktop/wm/preferences]\nbutton-layout='appmenu:minimize,maximize,close'\n",
  );
  // Electron would also look for the saved project in the new config folder, so
  // point it back to the usual one (the same as in electron/main.js).
  const userData = path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), '.config'), 'CAN bus planner');
  return {
    args: ['--ozone-platform=wayland', `--user-data-dir=${userData}`],
    env: { XDG_CONFIG_HOME: config, GSETTINGS_BACKEND: 'keyfile' },
  };
}

const server = await createServer();
await server.listen();

const { args, env } = wslWindow();
const child = spawn(electron, ['.', ...args, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, ...env, DEV_URL: server.resolvedUrls.local[0] },
});
child.on('close', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill());
