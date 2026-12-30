const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  loadState: () => ipcRenderer.invoke('store:load'),
  saveState: (data) => ipcRenderer.invoke('store:save', data),
  notifyDesktop: (title, body) => ipcRenderer.invoke('notify:desktop', { title, body }),
  sendTelegram: (botToken, chatId, text) =>
    ipcRenderer.invoke('notify:telegram', { botToken, chatId, text })
});
