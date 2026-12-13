// The only functions the page can call outside the browser sandbox.
// Typed for the UI in src/desktop.d.ts.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  setTheme: (theme) => ipcRenderer.send('set-theme', theme),
});
