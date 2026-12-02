const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cgabFiles', Object.freeze({
  savePdf: (companyId, category, originalName, dataUrl) =>
    ipcRenderer.invoke('cgab:save-pdf', { companyId, category, originalName, base64: dataUrl }),
  openPdf: (documentId) => ipcRenderer.invoke('cgab:open-pdf', documentId),
  readPdfText: (dataUrl) => ipcRenderer.invoke('cgab:read-pdf-text', dataUrl)
}));
