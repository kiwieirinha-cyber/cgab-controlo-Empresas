const { app, BrowserWindow, Menu, shell } = require("electron");
const path = require("node:path");

app.setName("CGAB Controlo Contabilístico");

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1050,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#f5f7fb",
    title: "CGAB | Controlo Contabilístico",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  // Só permite abrir o Portal das Finanças no navegador predefinido.
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      if (target.protocol === "https:" && target.hostname === "www.portaldasfinancas.gov.pt") {
        shell.openExternal(target.href);
      }
    } catch (error) {
      // Bloqueia URLs inválidos ou inesperados.
    }
    return { action: "deny" };
  });

  win.loadFile(path.join(__dirname, "index.html"));
  win.once("ready-to-show", () => win.show());
}

app.whenReady().then(() => {
  // Os dados permanecem no perfil local do utilizador Windows.
  app.setPath("userData", path.join(app.getPath("appData"), "CGAB Controlo Contabilistico"));
  Menu.setApplicationMenu(null);
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
