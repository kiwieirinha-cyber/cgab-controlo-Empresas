const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');

app.setName('CGAB Controlo Contabilístico');
const documents = new Map();
let documentsRoot;
let registryFile;
let backupsRoot;
let mainWindow;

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

ipcMain.handle('cgab:delete-pdf', async (_event, id) => {
  const key = String(id || '');
  const file = documents.get(key);
  if (!file) throw new Error('Documento não encontrado no armazenamento local.');
  const resolved = path.resolve(file);
  const root = path.resolve(documentsRoot) + path.sep;
  if (!resolved.startsWith(root)) throw new Error('Localização de documento inválida.');
  documents.delete(key);
  try {
    await saveRegistry();
  } catch (error) {
    documents.set(key, file);
    throw new Error('Não foi possível atualizar o índice dos documentos. ' + error.message);
  }
  try { await fs.rm(resolved, { force: true }); }
  catch (error) {
    documents.set(key, file);
    await saveRegistry();
    throw new Error('Não foi possível apagar o ficheiro local. ' + error.message);
  }
  return true;
});

async function extractPdfTextAndLayout(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), disableWorker: true, useSystemFonts: true }).promise;
  const pages = [];
  const textPages = [];
  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    const items = content.items
      .filter(item => typeof item.str === 'string' && item.str.trim())
      .map(item => ({
        str: item.str.trim(),
        x: Number(item.transform?.[4] || 0),
        y: Number(item.transform?.[5] || 0),
        width: Number(item.width || 0)
      }));
    pages.push({ page: pageNo, items });
    // Texto reconstruído por linhas, preservando a ordem horizontal dos elementos.
    const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const item of sorted) {
      let line = lines.find(row => Math.abs(row.y - item.y) <= 3.5);
      if (!line) { line = { y: item.y, items: [] }; lines.push(line); }
      line.items.push(item);
    }
    textPages.push(lines
      .sort((a, b) => b.y - a.y)
      .map(row => row.items.sort((a, b) => a.x - b.x).map(item => item.str).join(' '))
      .join('\\n'));
  }
  return { text: textPages.join('\\n'), pages: pdf.numPages, layout: pages };
}

ipcMain.handle('cgab:read-stored-pdf-text', async (_event, documentId) => {
  const id = String(documentId || '');
  const storedPath = documents.get(id);
  if (!storedPath || !storedPath.startsWith(documentsRoot + path.sep)) {
    throw new Error('O documento não foi encontrado no arquivo local do CGAB.');
  }
  const buffer = await fs.readFile(storedPath);
  if (buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('O ficheiro arquivado não é um PDF válido.');
  try {
    return await extractPdfTextAndLayout(buffer);
  } catch (error) {
    console.error('Erro na leitura do PDF arquivado:', error);
    throw new Error('Não foi possível extrair texto do PDF arquivado. Confirma se é pesquisável.');
  }
});

ipcMain.handle('cgab:read-pdf-text', async (_event, dataUrl) => {
  const buffer = decodePdf(dataUrl);
  try {
    return await extractPdfTextAndLayout(buffer);
  } catch (error) {
    console.error('Erro na leitura do PDF:', error);
    throw new Error('Não foi possível extrair o texto deste PDF. Confirma se é um PDF pesquisável (não apenas uma imagem).');
  }
});

ipcMain.handle('cgab:save-report-pdf', async (_event, data) => {
  let printWindow;
  try {
    const html = typeof data?.html === 'string' ? data.html : '';
    if (!html || html.length > 20 * 1024 * 1024) throw new Error('O conteúdo do relatório está vazio ou excede o limite permitido.');
    const suggested = String(data?.fileName || 'Relatorio_Gestao.pdf').replace(/[\\/:*?"<>|]/g, '_');
    const choice = await dialog.showSaveDialog(mainWindow, {
      title: 'Guardar Relatório de Gestão em PDF',
      defaultPath: suggested.toLowerCase().endsWith('.pdf') ? suggested : suggested + '.pdf',
      buttonLabel: 'Guardar PDF',
      filters: [{ name: 'Documento PDF', extensions: ['pdf'] }]
    });
    if (choice.canceled || !choice.filePath) return { canceled: true };
    printWindow = new BrowserWindow({
      show: false,
      width: 1100,
      height: 900,
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    await printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    await new Promise(resolve => setTimeout(resolve, 350));
    const pdf = await printWindow.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0.45, bottom: 0.45, left: 0.45, right: 0.45 }
    });
    await fs.writeFile(choice.filePath, pdf);
    return { canceled: false, filePath: choice.filePath };
  } catch (error) {
    console.error('Erro ao exportar relatório para PDF:', error);
    throw new Error('Não foi possível guardar o relatório em PDF. ' + error.message);
  } finally {
    if (printWindow && !printWindow.isDestroyed()) printWindow.close();
  }
});

function timestampForName(date = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth()+1)}-${p(date.getDate())}_${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}
async function copyIfExists(source, destination) {
  try { await fs.access(source); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  await fs.rm(destination, { recursive: true, force: true });
  await fs.cp(source, destination, { recursive: true });
  return true;
}
async function writeBackupFolder(folder, snapshot, kind) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw new Error('Não foram recebidos os dados da aplicação.');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'dados-aplicacao.json'), JSON.stringify(snapshot, null, 2), 'utf8');
  await copyIfExists(documentsRoot, path.join(folder, 'Documentos'));
  await copyIfExists(registryFile, path.join(folder, 'documentos-index.json'));
  const manifest = { app: 'CGAB Controlo Contabilístico', formatVersion: 1, createdAt: new Date().toISOString(), kind, includes: ['dados-aplicacao.json', 'Documentos', 'documentos-index.json'] };
  await fs.writeFile(path.join(folder, 'cgab-backup.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}
async function pruneAutomaticBackups() {
  await fs.mkdir(backupsRoot, { recursive: true });
  const entries = await fs.readdir(backupsRoot, { withFileTypes: true });
  const folders = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('Automatica_')) continue;
    const full = path.join(backupsRoot, entry.name);
    try { const stat = await fs.stat(full); folders.push({ full, mtime: stat.mtimeMs }); } catch {}
  }
  folders.sort((a,b) => b.mtime-a.mtime);
  for (const old of folders.slice(10)) await fs.rm(old.full, { recursive: true, force: true });
}
ipcMain.handle('cgab:backup-create', async (event, data) => {
  try {
    const mode = data?.mode === 'automatic' ? 'automatic' : 'manual';
    let parent = backupsRoot;
    if (mode === 'manual') {
      const choice = await dialog.showOpenDialog(mainWindow, { title: 'Escolher destino da cópia de segurança', properties: ['openDirectory', 'createDirectory'] });
      if (choice.canceled || !choice.filePaths?.[0]) return { canceled: true };
      parent = choice.filePaths[0];
    }
    await fs.mkdir(parent, { recursive: true });
    const name = `${mode === 'automatic' ? 'Automatica' : 'CGAB_Backup'}_${timestampForName()}`;
    const folder = path.join(parent, name);
    const manifest = await writeBackupFolder(folder, data.snapshot, mode);
    if (mode === 'automatic') await pruneAutomaticBackups();
    return { canceled: false, name, path: folder, createdAt: manifest.createdAt, mode };
  } catch (error) {
    console.error('Erro na cópia de segurança:', error);
    throw new Error('Não foi possível criar a cópia de segurança. ' + error.message);
  }
});
ipcMain.handle('cgab:backup-list', async () => {
  await fs.mkdir(backupsRoot, { recursive: true });
  const entries = await fs.readdir(backupsRoot, { withFileTypes: true });
  const list = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(backupsRoot, entry.name);
    try { const manifest = JSON.parse(await fs.readFile(path.join(folder, 'cgab-backup.json'), 'utf8')); list.push({ name: entry.name, path: folder, createdAt: manifest.createdAt, kind: manifest.kind }); } catch {}
  }
  return list.sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt)));
});
ipcMain.handle('cgab:backup-restore', async (event, snapshot) => {
  try {
    const choice = await dialog.showOpenDialog(mainWindow, { title: 'Selecionar a pasta da cópia de segurança CGAB', properties: ['openDirectory'] });
    if (choice.canceled || !choice.filePaths?.[0]) return { canceled: true };
    const source = choice.filePaths[0];
    const manifest = JSON.parse(await fs.readFile(path.join(source, 'cgab-backup.json'), 'utf8'));
    if (manifest.app !== 'CGAB Controlo Contabilístico' || manifest.formatVersion !== 1) throw new Error('A pasta selecionada não é uma cópia de segurança CGAB reconhecida.');
    const restoredData = JSON.parse(await fs.readFile(path.join(source, 'dados-aplicacao.json'), 'utf8'));
    if (!restoredData || typeof restoredData !== 'object' || Array.isArray(restoredData)) throw new Error('O ficheiro de dados da cópia não é válido.');
    // Criar uma cópia de segurança interna do estado atual antes de restaurar.
    const safety = path.join(backupsRoot, `Antes_Restauro_${timestampForName()}`);
    await writeBackupFolder(safety, snapshot || {}, 'antes-restauro');
    await fs.mkdir(documentsRoot, { recursive: true });
    await copyIfExists(path.join(source, 'Documentos'), documentsRoot);
    const sourceRegistry = path.join(source, 'documentos-index.json');
    if (await copyIfExists(sourceRegistry, registryFile)) await loadRegistry();
    else { documents.clear(); await saveRegistry(); }
    return { canceled: false, snapshot: restoredData, restoredFrom: source, safetyBackup: safety };
  } catch (error) {
    console.error('Erro ao restaurar cópia:', error);
    throw new Error('Não foi possível restaurar a cópia de segurança. ' + error.message);
  }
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
  mainWindow = win;
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => win.show());
}

app.whenReady().then(async () => {
  const appData = app.getPath('appData');
  app.setPath('userData', path.join(appData, 'CGAB Controlo Contabilistico'));
  documentsRoot = path.join(app.getPath('userData'), 'Documentos');
  registryFile = path.join(app.getPath('userData'), 'documentos-index.json');
  backupsRoot = path.join(app.getPath('userData'), 'Backups');
  Menu.setApplicationMenu(null);
  await fs.mkdir(documentsRoot, { recursive: true });
  await loadRegistry();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
