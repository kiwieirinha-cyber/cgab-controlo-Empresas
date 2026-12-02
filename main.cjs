const { app, BrowserWindow, Menu, shell, ipcMain } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");

app.setName("CGAB Controlo Contabilístico");
const documents = new Map();
const registryPath = () => path.join(app.getPath('userData'), 'documentos-index.json');
async function loadRegistry() { try { const data = JSON.parse(await fs.readFile(registryPath(), 'utf8')); for (const [id, file] of Object.entries(data)) documents.set(id, file); } catch {} }
async function saveRegistry() { await fs.writeFile(registryPath(), JSON.stringify(Object.fromEntries(documents)), 'utf8'); }
function safePart(value) { return String(value || 'sem-identificacao').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'sem-identificacao'; }
function decodePdf(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:application/pdf;base64,')) throw new Error('O ficheiro selecionado não é um PDF válido.');
  const buffer = Buffer.from(dataUrl.split(',')[1], 'base64');
  if (buffer.length > 25 * 1024 * 1024) throw new Error('O PDF não pode ultrapassar 25 MB.');
  if (buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('O conteúdo do ficheiro não corresponde a um PDF.');
  return buffer;
}
ipcMain.handle('cgab:save-pdf', async (_event, data) => {
  const buffer = decodePdf(data.base64);
  const id = crypto.randomUUID();
  const folder = path.join(app.getPath('userData'), 'Documentos', safePart(data.companyId), safePart(data.category));
  await fs.mkdir(folder, { recursive: true });
  const filename = `${id}.pdf`;
  await fs.writeFile(path.join(folder, filename), buffer, { flag: 'wx' });
  documents.set(id, path.join(folder, filename));
  await saveRegistry();
  return { id, name: String(data.originalName || 'documento.pdf').replace(/[\\/:*?"<>|]/g, '_'), size: buffer.length };
});
ipcMain.handle('cgab:open-pdf', async (_event, id) => {
  const file = documents.get(id);
  if (!file) throw new Error('Documento não encontrado nesta sessão. Fecha e volta a abrir o programa para atualizar a lista de documentos.');
  if (!file.startsWith(path.join(app.getPath('userData'), 'Documentos') + path.sep)) throw new Error('Localização de documento inválida.');
  await fs.access(file);
  await shell.openPath(file);
  return true;
});
ipcMain.handle('cgab:read-pdf-text', async (_event, dataUrl) => {
  // Texto PDF extraído no renderer através de PDF.js; esta ação valida o documento recebido.
  decodePdf(dataUrl);
  return true;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1050, minHeight: 700, show: false,
    autoHideMenuBar: true, backgroundColor: "#f5f7fb", title: "CGAB | Controlo Contabilístico",
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    try { const target = new URL(url); if (target.protocol === "https:" && target.hostname === "www.portaldasfinancas.gov.pt") shell.openExternal(target.href); } catch {}
    return { action: "deny" };
  });
  win.loadFile(path.join(__dirname, "index.html"));
  win.once("ready-to-show", () => win.show());
}
app.whenReady().then(async () => {
  app.setPath("userData", path.join(app.getPath("appData"), "CGAB Controlo Contabilistico"));
  Menu.setApplicationMenu(null); await loadRegistry(); createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
