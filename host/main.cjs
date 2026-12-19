const { app, BrowserWindow, dialog, ipcMain, desktopCapturer, screen } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const archiver = require('archiver');

let mainWindow;
let selectedProjectPath = null;
const projectArchives = new Map();

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 720,
    minWidth: 700,
    minHeight: 600,
    title: 'DAW Collab — Host',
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
app.on('before-quit', () => {
  for (const archive of projectArchives.values()) fs.promises.unlink(archive.path).catch(() => {});
});

ipcMain.handle('choose-project', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose the DAW project folder',
    properties: ['openDirectory']
  });
  selectedProjectPath = result.canceled ? null : result.filePaths[0];
  return selectedProjectPath;
});

ipcMain.handle('create-project-archive', async () => {
  if (!selectedProjectPath) throw new Error('Choose a project folder first.');
  const transferId = randomUUID();
  const archivePath = path.join(os.tmpdir(), `daw-collab-${transferId}.zip`);
  const files = [];
  const directories = [];
  const pendingDirs = [selectedProjectPath];

  // Walk only regular files/directories. Symlinks are skipped so a shared
  // project cannot pull unrelated paths into the downloadable archive.
  while (pendingDirs.length) {
    const directory = pendingDirs.pop();
    const entries = await fsp.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        pendingDirs.push(absolutePath);
        const relativePath = path.relative(selectedProjectPath, absolutePath).split(path.sep).join('/');
        if (relativePath && !relativePath.startsWith('../')) directories.push(relativePath);
      }
      else if (entry.isFile()) {
        const relativePath = path.relative(selectedProjectPath, absolutePath).split(path.sep).join('/');
        if (relativePath && !relativePath.startsWith('../')) files.push({ absolutePath, relativePath });
      }
    }
  }

  const output = fs.createWriteStream(archivePath, { flags: 'wx' });
  const zip = archiver('zip', { zlib: { level: 1 } });
  const finished = new Promise((resolve, reject) => {
    output.once('close', resolve);
    output.once('error', reject);
    zip.once('error', reject);
  });
  zip.pipe(output);
  zip.append('', { name: `${path.basename(selectedProjectPath)}/` });
  for (const directory of directories) zip.append('', { name: `${path.basename(selectedProjectPath)}/${directory}/` });
  for (const file of files) zip.file(file.absolutePath, { name: path.posix.join(path.basename(selectedProjectPath), file.relativePath) });
  zip.finalize();
  try {
    await finished;
    const { size } = await fsp.stat(archivePath);
    projectArchives.set(transferId, { path: archivePath, size });
    return { transferId, fileName: `${path.basename(selectedProjectPath)}-copy.zip`, size };
  } catch (error) {
    await fsp.unlink(archivePath).catch(() => {});
    throw error;
  }
});

ipcMain.handle('read-project-archive-chunk', async (_event, transferId, offset, length) => {
  const archive = projectArchives.get(transferId);
  if (!archive || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 1 || length > 256 * 1024 || offset >= archive.size) {
    throw new Error('Invalid project archive request.');
  }
  const buffer = Buffer.alloc(Math.min(length, archive.size - offset));
  const file = await fsp.open(archive.path, 'r');
  try {
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead);
  } finally {
    await file.close();
  }
});

ipcMain.handle('delete-project-archive', async (_event, transferId) => {
  const archive = projectArchives.get(transferId);
  if (!archive) return false;
  projectArchives.delete(transferId);
  await fsp.unlink(archive.path).catch(() => {});
  return true;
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
