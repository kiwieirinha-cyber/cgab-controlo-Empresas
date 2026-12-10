const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cgabFiles', Object.freeze({
  savePdf: (companyId, category, originalName, dataUrl) =>
    ipcRenderer.invoke('cgab:save-pdf', { companyId, category, originalName, base64: dataUrl }),
  openPdf: (documentId) => ipcRenderer.invoke('cgab:open-pdf', documentId),
  deletePdf: (documentId) => ipcRenderer.invoke('cgab:delete-pdf', documentId),
  readPdfText: (dataUrl) => ipcRenderer.invoke('cgab:read-pdf-text', dataUrl),
  readStoredPdfText: (documentId) => ipcRenderer.invoke('cgab:read-stored-pdf-text', documentId),
  saveReportPdf: (html, fileName) => ipcRenderer.invoke('cgab:save-report-pdf', { html, fileName }),
  createBackup: (snapshot, mode = 'manual') => ipcRenderer.invoke('cgab:backup-create', { snapshot, mode }),
  listBackups: () => ipcRenderer.invoke('cgab:backup-list'),
  restoreBackup: (snapshot) => ipcRenderer.invoke('cgab:backup-restore', snapshot)
}));
