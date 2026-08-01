// preload 必须使用 CommonJS（sandbox 模式不支持 ESM）
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hex64', {
  encode: (text) => ipcRenderer.invoke('hex64:encode', text),
  operate: (op, primary, secondary) => ipcRenderer.invoke('hex64:operate', op, primary, secondary),
  lookup: (index) => ipcRenderer.invoke('hex64:lookup', index),
  list: () => ipcRenderer.invoke('hex64:list'),
  compile: (text) => ipcRenderer.invoke('hex64:compile', text),
  search: (keyword) => ipcRenderer.invoke('hex64:search', keyword),
  stats: () => ipcRenderer.invoke('hex64:stats'),
  history: () => ipcRenderer.invoke('hex64:history'),
  openExternal: (url) => ipcRenderer.invoke('hex64:open-external', url),
});
