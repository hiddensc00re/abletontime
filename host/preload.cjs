const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hostBridge', {
  chooseProject: () => ipcRenderer.invoke('choose-project'),
  listScreens: () => ipcRenderer.invoke('list-screens'),
  screenSize: () => ipcRenderer.invoke('screen-size'),
  remoteInput: (input) => ipcRenderer.invoke('remote-input', input)
});
