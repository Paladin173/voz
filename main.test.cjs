const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

function launch(argv = []) {
  const app = new EventEmitter(), handlers = new Map(), windows = [];
  let quits = 0, kills = 0;
  Object.assign(app, {
    isPackaged: false,
    commandLine: { hasSwitch: () => false },
    requestSingleInstanceLock: () => true,
    getVersion: () => 'test',
    whenReady: () => ({ then: fn => fn() }),
    quit: () => { quits++; app.emit('before-quit'); }
  });
  class Window extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      this.hidden = false;
      windows.push(this);
    }
    setMenu() {}
    loadFile() {}
    hide() { this.hidden = true; }
    show() { this.hidden = false; }
    focus() {}
  }
  class Tray extends EventEmitter {
    setToolTip() {}
    setContextMenu() {}
  }
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdout.setEncoding = child.stderr.setEncoding = () => {};
  child.kill = () => { kills++; };
  const modules = {
    electron: { app, BrowserWindow: Window, Tray, Menu: { buildFromTemplate: x => x },
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      nativeImage: { createFromPath: () => ({}) } },
    fs: { mkdirSync() {}, statSync() { throw new Error('No log'); }, appendFileSync() {} },
    child_process: { spawn: () => child }
  };
  const context = {
    require: name => modules[name] || require(name),
    process: { argv, platform: 'win32', on() {} },
    __dirname: __dirname
  };
  vm.runInNewContext(`(function() { ${fs.readFileSync('main.js', 'utf8')}\n })()`, context);
  return { app, handlers, windows, quits: () => quits, kills: () => kills };
}

test('ordinary close and second instance preserve tray behavior', () => {
  const run = launch(), win = run.windows[0];
  let prevented = false;
  win.emit('close', { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(win.hidden, true);
  run.app.emit('second-instance', {}, ['Voz.exe']);
  assert.equal(win.hidden, false);
  assert.equal(run.quits(), 0);
});

test('installer request quits the tray app and its recording helpers', () => {
  const run = launch(), win = run.windows[0];
  run.handlers.get('spawn')({ sender: { isDestroyed: () => false, send() {} } }, 'powershell.exe', []);
  run.app.emit('second-instance', {}, ['Voz.exe', '--quit-for-update']);
  assert.equal(run.quits(), 1);
  assert.equal(run.kills(), 1);
  let prevented = false;
  win.emit('close', { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
});

test('shutdown command without a running instance does not open Voz', () => {
  const run = launch(['Voz.exe', '--quit-for-update']);
  assert.equal(run.quits(), 1);
  assert.equal(run.windows.length, 0);
});

test('installer shutdown survives missing second-instance command-line arguments', () => {
  const run = launch();
  run.app.emit('second-instance', {}, [], '', { quitForUpdate: true });
  assert.equal(run.quits(), 1);
});
