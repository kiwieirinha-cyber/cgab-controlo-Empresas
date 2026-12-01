const { app, BrowserWindow, Menu } = require("electron");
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

  win.loadFile(path.join(__dirname, "index.html"));
  win.once("ready-to-show", () => win.show());
}

app.whenReady().then(() => {
  // A aplicação mantém os dados no perfil local do utilizador Windows.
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
