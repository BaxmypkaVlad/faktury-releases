/* Мост между окном и главным процессом: только нужные функции, без доступа к Node. */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const info = ipcRenderer.sendSync('app:info') || {};
contextBridge.exposeInMainWorld('desktop', {
  version: info.version,
  dataDir: () => info.dataDir,
  loadData: () => ipcRenderer.sendSync('data:load'),
  saveData: json => ipcRenderer.sendSync('data:save', json),
  dataSize: () => ipcRenderer.sendSync('data:size'),
  readErrors: () => ipcRenderer.sendSync('errors:read'),
  writeErrors: json => ipcRenderer.sendSync('errors:write', json),
  onMainError: fn => ipcRenderer.on('errors:changed', () => fn()),
  listBackups: () => ipcRenderer.sendSync('backup:list') || [],
  readBackup: name => ipcRenderer.sendSync('backup:read', name),
  backupNow: tag => ipcRenderer.sendSync('backup:now', tag),
  openDataDir: () => ipcRenderer.send('shell:openDataDir'),
  openExternal: url => ipcRenderer.send('shell:openExternal', url),
  savePdf: name => ipcRenderer.invoke('pdf:save', name),
  checkUpdates: () => ipcRenderer.send('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  onUpdate: fn => ipcRenderer.on('update', (e, u) => fn(u)),
});
