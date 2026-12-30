// A second, fresh Chromium for the pairing spec: the doriface web app in its own profile, as another computer's
// browser would see it. Electron is already a dependency, so no extra browser download is needed. The URL to open is
// the first http(s) argument.
const { app, BrowserWindow } = require("electron");

const url = process.argv.find((arg) => arg.startsWith("http://") || arg.startsWith("https://"));

app
  .whenReady()
  .then(() => {
    const window = new BrowserWindow({
      width: 1100,
      height: 800,
      show: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    return window.loadURL(url ?? "about:blank");
  })
  .catch((error) => {
    // A spec that reloads before the first load is done ends that load; the window is fine.
    if (error?.code === "ERR_ABORTED") return;
    console.error("Electron E2E page launch failed");
    app.exit(1);
  });

app.on("window-all-closed", () => app.quit());
