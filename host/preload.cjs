const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hostBridge', {
  chooseProject: () => ipcRenderer.invoke('choose-project'),
  createProjectArchive: () => ipcRenderer.invoke('create-project-archive'),
  readProjectArchiveChunk: (transferId, offset, length) => ipcRenderer.invoke('read-project-archive-chunk', transferId, offset, length),
  deleteProjectArchive: (transferId) => ipcRenderer.invoke('delete-project-archive', transferId),
  listScreens: () => ipcRenderer.invoke('list-screens'),
  screenSize: () => ipcRenderer.invoke('screen-size'),
  remoteInput: (input) => ipcRenderer.invoke('remote-input', input)
});
