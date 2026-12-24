const { app, BrowserWindow, Tray, Menu, ipcMain, shell, nativeImage, Notification } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os'), cp = require('child_process');
const QUIT_FOR_UPDATE_ARG = '--quit-for-update';
const quitForUpdate = process.argv.includes(QUIT_FOR_UPDATE_ARG) || app.commandLine.hasSwitch('quit-for-update');
if (!app.requestSingleInstanceLock({ quitForUpdate })) { app.quit(); return; }
if (quitForUpdate) { app.quit(); return; }
let win, tray, quitting = false;
const procs = new Map(); let pid = 0;
const HIDDEN_ARG = '--hidden';
const startHidden = process.argv.includes(HIDDEN_ARG);
const canManageLoginItem = () => process.platform === 'win32' && app.isPackaged;
if (canManageLoginItem()) app.setAppUserModelId('app.voz.dictation');
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

// Electron reports launchItems[].args without switches such as --hidden, so read the Run value itself.
function readRunCommand(name) {
  try {
    const out = cp.execFileSync('reg.exe', ['query', RUN_KEY, '/v', name], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = out.match(new RegExp(`^\\s*${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.*?)\\s*$`, 'm'));
    return m ? m[1] : null;
  } catch { return null; }
}

function getLoginItemState() {
  if (!canManageLoginItem()) return { supported: false, launchAtLogin: false, startMinimized: false };
  const settings = app.getLoginItemSettings({ path: process.execPath, args: [], name: 'Voz' });
  const launchItems = Array.isArray(settings.launchItems) ? settings.launchItems : [];
  const vozItems = launchItems.filter(item => item && item.name === 'Voz');
  const launchAtLogin = vozItems.length > 0
    ? vozItems.some(item => item.enabled !== false)
    : Boolean(settings.openAtLogin || settings.executableWillLaunchAtLogin);
  const userItem = vozItems.find(item => item.scope === 'user' && item.enabled !== false);
  // null means Windows has the Voz entry but it could not be read back (e.g. reg.exe blocked by policy).
  let startMinimized = false;
  if (launchAtLogin && userItem) {
    const runCommand = readRunCommand('Voz');
    startMinimized = runCommand === null ? null : runCommand.split(/\s+/).includes(HIDDEN_ARG);
  }
  return { supported: true, launchAtLogin, startMinimized };
}

const LOG_DIR = path.join(os.homedir(), '.voz'), LOG_FILE = path.join(LOG_DIR, 'voz.log'), LOG_MAX = 1024 * 1024;
const redact = s => String(s).replace(/gsk_[A-Za-z0-9_\-]+/g, 'gsk_[REDACTED]').replace(/(Bearer\s+)[^\s"']+/gi, '$1[REDACTED]');
function writeLog(level, msg) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    try { if (fs.statSync(LOG_FILE).size > LOG_MAX) fs.renameSync(LOG_FILE, LOG_FILE + '.1'); } catch {}
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} [${level}] ${redact(msg)}\n`, 'utf8');
  } catch {}
}
process.on('uncaughtException', e => writeLog('ERROR', 'main uncaught: ' + (e && e.stack || e)));
process.on('unhandledRejection', e => writeLog('ERROR', 'main unhandled rejection: ' + (e && e.stack || e)));
writeLog('INFO', `Voz ${app.getVersion()} starting (packaged=${app.isPackaged}, hidden=${startHidden}, ${process.platform} ${os.release()})`);

function show() { if (!win) return; win.show(); win.focus(); }
app.on('second-instance', (_event, argv, _directory, data) => {
  if (data?.quitForUpdate === true || argv.includes(QUIT_FOR_UPDATE_ARG)) {
    writeLog('INFO', 'Installer requested graceful shutdown');
    app.quit();
  } else show();
});

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1040, height: 720, minWidth: 380, minHeight: 560, title: 'Voz', autoHideMenuBar: true,
    show: !startHidden,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: false, nodeIntegration: false, sandbox: false }
  });
  win.setMenu(null);
  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2) writeLog(level === 2 ? 'WARN' : 'ERROR', `renderer: ${message} (${path.basename(sourceId || '')}:${line})`);
  });
  win.webContents.on('render-process-gone', (_e, d) => writeLog('ERROR', 'renderer gone: ' + JSON.stringify(d)));
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } });
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')));
  tray.setToolTip('Voz — hold your talk key to dictate');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Voz', click: show },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on('click', show);
});

app.on('before-quit', () => { quitting = true; for (const p of procs.values()) { try { p.kill(); } catch {} } });
app.on('window-all-closed', () => {});

const norm = p => p.replace(/^~/, os.homedir());
ipcMain.handle('fs.readFile', async (_, p, enc) => { const b = await fs.promises.readFile(norm(p)); return enc ? b.toString('utf8') : new Uint8Array(b); });
ipcMain.handle('fs.writeFile', async (_, p, d, enc) => { await fs.promises.writeFile(norm(p), typeof d === 'string' ? d : Buffer.from(d), enc || undefined); return true; });
ipcMain.handle('fs.stat', async (_, p) => { const s = await fs.promises.stat(norm(p)); return { size: s.size, mtimeMs: s.mtimeMs }; });
ipcMain.handle('fs.mkdir', async (_, p, o) => { await fs.promises.mkdir(norm(p), o); return true; });
ipcMain.handle('fs.rm', async (_, p, o) => { await fs.promises.rm(norm(p), { force: true, ...(o || {}) }); return true; });
ipcMain.handle('log.write', (_, level, msg) => { writeLog(String(level || 'INFO').toUpperCase(), msg); return true; });
ipcMain.handle('os.platform', () => process.platform === 'win32' ? 'win32' : process.platform);
ipcMain.handle('os.homedir', () => os.homedir());
ipcMain.handle('shell.openPath', async (_, p) => { const r = await shell.openPath(norm(p)); if (r) throw new Error(r); return true; });
ipcMain.handle('win.show', () => { show(); return true; });
ipcMain.handle('app.getLoginItem', () => getLoginItemState());
ipcMain.handle('app.getVersion', () => app.getVersion());
ipcMain.handle('app.getAudioInputScript', () => fs.promises.readFile(path.join(__dirname, 'audio-input.ps1'), 'utf8'));
ipcMain.handle('app.setMicrophoneMuted', (_, selected, muted) => {
  if (process.platform !== 'win32' || typeof selected !== 'string' || typeof muted !== 'boolean') throw new Error('Invalid microphone mute request.');
  return new Promise((resolve, reject) => {
    const script = app.isPackaged
      ? path.join(process.resourcesPath, 'app.asar.unpacked', 'audio-input.ps1')
      : path.join(__dirname, 'audio-input.ps1');
    cp.execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Selected', selected || 'default', '-Action', muted ? 'Mute' : 'Unmute'],
      { windowsHide: true, timeout: 15000 }, (error, stdout, stderr) => {
        if (error) { reject(new Error((stderr || error.message).trim())); return; }
        try {
          const actual = JSON.parse(stdout);
          if (actual.muted !== muted) throw new Error('Windows did not apply the microphone mute setting.');
          resolve(actual);
        } catch (e) { reject(e); }
      });
  });
});
ipcMain.handle('notification.show', (_, options) => {
  if (!options || typeof options.body !== 'string' || !Notification.isSupported()) throw new Error('Desktop notifications are unavailable.');
  const notice = new Notification({ title: 'Voz', body: options.body });
  notice.on('click', show);
  notice.show();
  return true;
});
ipcMain.handle('app.setLoginItem', (_, opts) => {
  if (!canManageLoginItem()) throw new Error('Windows startup setting is only available in the installed Windows app.');
  if (!opts || typeof opts !== 'object' || Array.isArray(opts) || typeof opts.launchAtLogin !== 'boolean' || typeof opts.startMinimized !== 'boolean') {
    throw new Error('Invalid login item settings.');
  }
  if (opts.launchAtLogin) {
    app.setLoginItemSettings({ openAtLogin: false, enabled: false, path: process.execPath, args: [], name: 'Voz' });
    app.setLoginItemSettings({ openAtLogin: false, enabled: false, path: process.execPath, args: [HIDDEN_ARG], name: 'Voz' });
    app.setLoginItemSettings({ openAtLogin: true, enabled: true, path: process.execPath, args: opts.startMinimized ? [HIDDEN_ARG] : [], name: 'Voz' });
  } else {
    app.setLoginItemSettings({ openAtLogin: false, enabled: false, path: process.execPath, args: [], name: 'Voz' });
    app.setLoginItemSettings({ openAtLogin: false, enabled: false, path: process.execPath, args: [HIDDEN_ARG], name: 'Voz' });
  }
  const actual = getLoginItemState();
  if (actual.launchAtLogin !== opts.launchAtLogin || (opts.launchAtLogin && actual.startMinimized !== null && actual.startMinimized !== opts.startMinimized)) {
    throw new Error('Windows did not apply the startup setting.');
  }
  return actual;
});
ipcMain.handle('exec', (_, cmd, o) => new Promise(res => {
  cp.exec(cmd, { timeout: (o && o.timeout) || 60000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
    res({ stdout: stdout || '', stderr: stderr || '', code: err ? (typeof err.code === 'number' ? err.code : 1) : 0 });
  });
}));
ipcMain.handle('spawn', (e, cmd, args) => {
  const id = ++pid, wc = e.sender;
  const p = cp.spawn(cmd, args || [], { windowsHide: true });
  procs.set(id, p);
  const send = (ch, v) => { if (!wc.isDestroyed()) wc.send('proc', id, ch, v); };
  p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
  p.stdout.on('data', c => send('stdout', c)); p.stderr.on('data', c => send('stderr', c));
  p.on('error', er => send('error', er.message));
  p.on('exit', c => { procs.delete(id); send('exit', c); });
  return id;
});
ipcMain.handle('proc.write', (_, id, d) => { const p = procs.get(id); if (p && p.stdin.writable) p.stdin.write(d); return true; });
ipcMain.handle('proc.kill', (_, id) => { const p = procs.get(id); if (p) { try { p.kill(); } catch {} } return true; });
