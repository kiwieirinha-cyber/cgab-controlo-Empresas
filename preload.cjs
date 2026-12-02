const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cgabFiles', {
  savePdf: (companyId, category, originalName, base64) => ipcRenderer.invoke('cgab:save-pdf', { companyId, category, originalName, base64 }),
  openPdf: (documentId) => ipcRenderer.invoke('cgab:open-pdf', documentId),
  readPdfText: (base64) => ipcRenderer.invoke('cgab:read-pdf-text', base64)
});
