const { app, BrowserWindow, dialog, ipcMain, desktopCapturer, screen } = require('electron');
const path = require('node:path');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 720,
    minWidth: 700,
    minHeight: 600,
    title: 'Ableton Collab — Host',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadURL('http://127.0.0.1:8787/host.html');
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

ipcMain.handle('choose-project', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose the Ableton Live project folder',
    properties: ['openDirectory']
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('list-screens', async () => {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 320, height: 200 } });
  return sources.map((source) => ({
    id: source.id,
    name: source.name,
    displayId: source.display_id,
    thumbnail: source.thumbnail.toDataURL()
  }));
});

ipcMain.handle('screen-size', () => {
  const displays = screen.getAllDisplays();
  return displays.map(({ id, bounds, scaleFactor }) => ({ id, bounds, scaleFactor }));
});

let inputController;
async function getInputController() {
  if (!inputController) {
    inputController = import('@nut-tree-fork/nut-js').then((nut) => nut);
  }
  return inputController;
}

ipcMain.handle('remote-input', async (_event, input) => {
  const nut = await getInputController();
  const { mouse, keyboard, Button, Key, Point } = nut;
  if (input.type === 'move') {
    await mouse.setPosition(new Point(Math.round(input.x), Math.round(input.y)));
  } else if (input.type === 'button') {
    const button = input.button === 'right' ? Button.RIGHT : input.button === 'middle' ? Button.MIDDLE : Button.LEFT;
    if (input.down) await mouse.pressButton(button); else await mouse.releaseButton(button);
  } else if (input.type === 'wheel') {
    await mouse.scrollDown(Math.max(0, Math.round(input.deltaY / 100)));
    await mouse.scrollUp(Math.max(0, Math.round(-input.deltaY / 100)));
  } else if (input.type === 'key') {
    const aliases = { Enter: Key.Enter, Escape: Key.Escape, Backspace: Key.Backspace, Delete: Key.Delete,
      Tab: Key.Tab, Space: Key.Space, ArrowUp: Key.Up, ArrowDown: Key.Down, ArrowLeft: Key.Left,
      ArrowRight: Key.Right, Shift: Key.LeftShift, Control: Key.LeftControl, Alt: Key.LeftAlt,
      Meta: process.platform === 'darwin' ? Key.LeftCmd : Key.LeftSuper };
    if (input.key.length === 1) {
      if (input.down && !input.repeat) await keyboard.type(input.key);
    } else if (aliases[input.key]) {
      if (input.down) await keyboard.pressKey(aliases[input.key]); else await keyboard.releaseKey(aliases[input.key]);
    }
  }
  return true;
});
