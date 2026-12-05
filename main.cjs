const { app, BrowserWindow, Menu, shell, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');

app.setName('CGAB Controlo Contabilístico');
const documents = new Map();
let documentsRoot;
let registryFile;

function safePart(value) {
  return String(value || 'sem-identificacao').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'sem-identificacao';
}
function decodePdf(dataUrl) {
  if (typeof dataUrl !== 'string' || !/^data:application\/pdf;base64,/i.test(dataUrl)) {
    throw new Error('O PDF não foi recebido corretamente. Selecione novamente o ficheiro.');
  }
  const encoded = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const buffer = Buffer.from(encoded, 'base64');
  if (!buffer.length) throw new Error('O ficheiro PDF está vazio.');
  if (buffer.length > 25 * 1024 * 1024) throw new Error('O PDF não pode ultrapassar 25 MB.');
  if (buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('O conteúdo do ficheiro não corresponde a um PDF válido.');
  return buffer;
}
async function loadRegistry() {
  try {
    const data = JSON.parse(await fs.readFile(registryFile, 'utf8'));
    for (const [id, file] of Object.entries(data)) {
      if (typeof file === 'string' && file.startsWith(documentsRoot + path.sep)) documents.set(id, file);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Não foi possível ler o índice de documentos:', error);
  }
}
async function saveRegistry() {
  await fs.mkdir(path.dirname(registryFile), { recursive: true });
  const temp = registryFile + '.tmp';
  await fs.writeFile(temp, JSON.stringify(Object.fromEntries(documents), null, 2), 'utf8');
  await fs.rename(temp, registryFile);
}

ipcMain.handle('cgab:save-pdf', async (_event, data) => {
  try {
    if (!data || typeof data !== 'object') throw new Error('Dados do documento não recebidos.');
    const buffer = decodePdf(data.base64);
    const company = safePart(data.companyId);
    const category = safePart(data.category);
    const folder = path.join(documentsRoot, company, category);
    await fs.mkdir(folder, { recursive: true });
    const id = crypto.randomUUID();
    const fullPath = path.join(folder, id + '.pdf');
    await fs.writeFile(fullPath, buffer, { flag: 'wx' });
    documents.set(id, fullPath);
    try { await saveRegistry(); }
    catch (error) { documents.delete(id); await fs.rm(fullPath, { force: true }); throw error; }
    return {
      id,
      name: String(data.originalName || 'documento.pdf').replace(/[\\/:*?"<>|]/g, '_'),
      size: buffer.length
    };
  } catch (error) {
    console.error('Erro ao guardar PDF:', error);
    throw new Error('Não foi possível guardar o PDF na pasta local do CGAB. ' + error.message);
  }
});

ipcMain.handle('cgab:open-pdf', async (_event, id) => {
  const file = documents.get(String(id || ''));
  if (!file) throw new Error('Documento não encontrado. Feche e volte a abrir o CGAB; se persistir, o índice do documento poderá estar em falta.');
  const resolved = path.resolve(file);
  if (!resolved.startsWith(path.resolve(documentsRoot) + path.sep)) throw new Error('Localização de documento inválida.');
  await fs.access(resolved);
  const result = await shell.openPath(resolved);
  if (result) throw new Error(result);
  return true;
});

ipcMain.handle('cgab:read-pdf-text', async (_event, dataUrl) => {
  decodePdf(dataUrl);
  return true;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1050, minHeight: 700, show: false,
    autoHideMenuBar: true, backgroundColor: '#f5f7fb', title: 'CGAB | Controlo Contabilístico',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Janela em branco criada pela própria aplicação para preparar a listagem de empresas para impressão.
    if (url === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1100,
          height: 800,
          autoHideMenuBar: true,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true
          }
        }
      };
    }
    try {
      const target = new URL(url);
      if (target.protocol === 'https:' && target.hostname === 'www.portaldasfinancas.gov.pt') shell.openExternal(target.href);
    } catch {}
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => win.show());
}

app.whenReady().then(async () => {
  const appData = app.getPath('appData');
  app.setPath('userData', path.join(appData, 'CGAB Controlo Contabilistico'));
  documentsRoot = path.join(app.getPath('userData'), 'Documentos');
  registryFile = path.join(app.getPath('userData'), 'documentos-index.json');
  Menu.setApplicationMenu(null);
  await fs.mkdir(documentsRoot, { recursive: true });
  await loadRegistry();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
