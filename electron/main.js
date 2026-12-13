// Electron entry point: opens the window around the React UI.
// The UI itself lives in src/ and knows nothing about Electron apart from the
// small bridge defined in preload.js.
const { app, BrowserWindow, Menu, ipcMain, nativeTheme } = require('electron');
const path = require('node:path');

// Set by scripts/dev.mjs. When empty, the built files in build/ are loaded.
const DEV_URL = app.isPackaged ? undefined : process.env.DEV_URL;

// Saved projects live in this folder. It keeps the app's first name on purpose:
// by default the folder follows productName, so renaming the app would make it
// start empty. A --user-data-dir on the command line still takes priority.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', path.join(app.getPath('appData'), 'CAN bus planner'));
}

// The menu bar in the UI doubles as the title bar. Windows still draws the
// minimise, maximise and close buttons on top of it, so Snap keeps working.
// Colours match --color-menubar and --color-text in src/theme/tokens.css. The
// height is 1px less than the menu bar so its bottom border stays visible.
function titleBarOverlay() {
  return nativeTheme.shouldUseDarkColors
    ? { color: '#24272b', symbolColor: '#e4e7ea', height: 35 }
    : { color: '#ffffff', symbolColor: '#1f2328', height: 35 };
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarOverlay(),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191b1e' : '#f2f4f6',
    // The page is an ordinary web page with no access to Node or the disk.
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Never open extra windows or leave the app's own page (reloading is fine).
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => {
    if (event.url !== win.webContents.getURL()) event.preventDefault();
  });

  const updateOverlay = () => win.setTitleBarOverlay(titleBarOverlay());
  nativeTheme.on('updated', updateOverlay);
  win.on('closed', () => nativeTheme.off('updated', updateOverlay));

  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'build', 'index.html'));
}

// Changing themeSource also changes prefers-color-scheme in the page, which is
// what the CSS follows. That keeps the page and the title bar buttons in step.
ipcMain.on('set-theme', (_event, theme) => {
  if (['system', 'light', 'dark'].includes(theme)) nativeTheme.themeSource = theme;
});

app.whenReady().then(() => {
  // Keep Electron's default menu (reload, developer tools) during development.
  if (!DEV_URL) Menu.setApplicationMenu(null);
  createWindow();
});

app.on('window-all-closed', () => app.quit());
