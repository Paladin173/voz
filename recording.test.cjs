const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const recording = require('./recording.js');

function wav(value, extraChunk = false) {
  const start = extraChunk ? 56 : 44, bytes = Buffer.alloc(start + 32000);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  if (extraChunk) { bytes.write('JUNK', 36); bytes.writeUInt32LE(3, 40); }
  bytes.write('data', start - 8); bytes.writeUInt32LE(32000, start - 4);
  for (let i = start; i < bytes.length; i += 2) bytes.writeInt16LE(value, i);
  return bytes;
}

test('near-silent webcam recording is rejected; quiet speech is preserved', () => {
  assert.throws(() => recording.checkSignal(recording.analyzeWav(wav(2))), /No usable audio/);
  assert.doesNotThrow(() => recording.checkSignal(recording.analyzeWav(wav(40))));
  const signal = recording.analyzeWav(wav(1000, true));
  assert.equal(signal.secs, 1);
  assert.equal(signal.peak, 1000 / 32768);
  assert.throws(() => recording.analyzeWav(wav(1000).subarray(0, 100)), /incomplete/);
});

test('low-confidence hallucinations are blocked, including short URLs and thank-you text', () => {
  for (const text of ['www.fema.org', 'www.feyyaz.tv', 'Thank you.']) {
    assert.throws(() => recording.checkTranscript({ text, segments: [{ avg_logprob: -1.5, no_speech_prob: 0.95 }] }, 2), /unreliable/);
  }
  assert.throws(() => recording.checkTranscript({ text: '' }, 2), /unreliable/);
  assert.throws(() => recording.checkTranscript({ error: 'bad response' }, 2), /invalid response/);
});

test('real short and long URLs and speech with an unreliable trailing segment are preserved', () => {
  assert.equal(recording.checkTranscript({ text: 'www.example.com', segments: [{ avg_logprob: -0.1, no_speech_prob: 0.01 }] }, 2), 'www.example.com');
  assert.equal(recording.checkTranscript({ text: 'www.example.com/a/long/dictated/path', segments: [{ avg_logprob: -0.1, no_speech_prob: 0.01 }] }, 21), 'www.example.com/a/long/dictated/path');
  assert.equal(recording.checkTranscript({ text: 'Thank you.', segments: [{ avg_logprob: -0.1 }] }, 2), 'Thank you.');
  assert.equal(recording.checkTranscript({ text: 'Test one two three', segments: [{ avg_logprob: -0.1 }, { avg_logprob: -2 }] }, 3), 'Test one two three');
});

function renderer() {
  const html = fs.readFileSync('index.html', 'utf8');
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
  const elements = new Map();
  const pillTimers = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      textContent: '', hidden: true, style: {}, classList: { toggle() {} }, setAttribute() {},
      getContext: () => ({ scale() {}, clearRect() {}, fillRect() {} })
    });
    return elements.get(selector);
  };
  const context = {
    VozRecording: recording, VozTone: require('./tone.js'), console, performance, Date, crypto,
    document: { querySelector: element, querySelectorAll: () => [], addEventListener() {} },
    window: {}, localStorage: { getItem: () => null }, navigator: {},
    ResizeObserver: class { observe() {} }, setInterval() {}, setTimeout(fn, delay) { if (delay === 4000) pillTimers.push(fn); }, clearTimeout() {},
    cancelAnimationFrame() {}, requestAnimationFrame() {}, devicePixelRatio: 1
  };
  for (const selector of ['#micStatus', '#recordingWarning', '#recordingReason', '#live']) element(selector);
  vm.createContext(context);
  vm.runInContext(script.replace(/\(async\(\)=>\{await load\(\);bindSettings\(\);[\s\S]*$/, `
globalThis.harness={onHold,holdProcess,transcribe,start,stop,startWatcher,startOverlay,webMic,bindSettings,waitFlags:()=>flagWrite,createStyle:typeof createStyle==='function'?createStyle:undefined,deleteStyle:typeof deleteStyle==='function'?deleteStyle:undefined,conflictingKeys:typeof conflictingKeys==='function'?conflictingKeys:undefined,finish,state:()=>st,restore(saved){st=saved;refreshStyles()},modes:()=>MODES,setup(desktop,mic=''){D=desktop;plat='win32';full=true;dir='test';st.cfg.autoPaste=true;st.cfg.mic=mic},phase:()=>phase};
}`), context);
  return { context, elements, api: context.harness, expirePill: () => pillTimers.pop()() };
}

test('muted input is shown on Home and capture failures offer reconnect without pasting', () => {
  const { api, elements } = renderer();
  api.onHold('micstate|{"name":"Webcam","muted":true,"level":1}', 'unused');
  assert.match(elements.get('#micStatus').textContent, /Webcam.*MUTED, not recording/);
  api.onHold('DOWN', 'unused');
  api.onHold('recorderr|Selected microphone is muted and not recording: Webcam', 'unused');
  assert.equal(api.phase(), 'idle');
  assert.equal(elements.get('#recordingWarning').hidden, false);
  assert.match(elements.get('#recordingReason').textContent, /muted/);
});

test('near-silent and suspicious recordings never reach cleanup or paste', async () => {
  for (const [audio, response] of [
    [wav(2), null],
    [wav(1000), { text: 'www.fema.org', segments: [{ avg_logprob: -2 }] }]
  ]) {
    let requests = 0, writes = 0;
    const { api, elements } = renderer();
    api.setup({
      fs: { stat: async () => ({ size: audio.length }), readFile: async () => audio, writeFile: async path => { if (!path.endsWith('state.flag')) writes++; } },
      childProcess: { exec: async () => { requests++; return { code: 0, stdout: JSON.stringify(response) }; } }
    });

    await api.holdProcess('test.wav');
    assert.equal(requests, response ? 1 : 0);
    assert.equal(writes, 0);
    assert.equal(elements.get('#recordingWarning').hidden, false);
    assert.equal(api.phase(), 'idle');
  }
});

test('reconnecting an unhealthy microphone keeps the warning visible', async () => {
  const { api, elements } = renderer();
  const process = {
    stdout: { on: (_event, callback) => callback('micstate|{"name":"Webcam","muted":true,"level":1}\nready\n') },
    stderr: { on() {} }, on() {}, kill: async () => {}
  };
  api.setup({ fs: { writeFile: async () => {} }, childProcess: { spawn: () => process } }, 'Webcam');
  assert.equal(await api.startWatcher(), false);
  assert.equal(elements.get('#recordingWarning').hidden, false);
  assert.match(elements.get('#recordingReason').textContent, /muted/);
});

test('selected microphone can request permission before matching device labels', async () => {
  const { api, context } = renderer();
  api.setup({}, 'Webcam');
  let permission = false, stopped = 0;
  const requests = [];
  context.navigator.mediaDevices = {
    enumerateDevices: async () => [{ kind: 'audioinput', label: permission ? 'Webcam' : '', deviceId: 'webcam-id' }],
    getUserMedia: async options => {
      requests.push(options);
      permission = true;
      return { getTracks: () => [{ stop: () => { stopped++; } }] };
    }
  };
  context.AudioContext = class {
    constructor() { this.sampleRate = 16000; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return {}; }
    async close() {}
  };
  const capture = await api.webMic();
  assert.equal(requests[0].audio, true);
  assert.equal(requests[1].audio.deviceId.exact, 'webcam-id');
  assert.equal(stopped, 1);
  await capture.stop();
  assert.equal(stopped, 2);
});

test('muted input notifies once and unmute uses the selected device readback', async () => {
  const { api, elements } = renderer();
  api.state().cfg.notify = true;
  const notifications = [];
  const actions = [];
  api.setup({
    fs: { writeFile: async () => {} },
    app: { setMicrophoneMuted: async (selected, muted) => { actions.push([selected, muted]); return { name: 'Webcam', muted, level: 1 }; } },
    notification: { show: async options => { notifications.push(options.body); } }
  }, 'Webcam');
  const state = 'micstate|{"name":"Webcam","muted":true,"level":1}';
  api.onHold(state, 'unused'); api.onHold(state, 'unused');
  assert.equal(notifications.length, 0);
  api.onHold('recorderr|Selected microphone is muted and not recording: Webcam', 'unused');
  api.onHold('recorderr|Selected microphone is muted and not recording: Webcam', 'unused');
  assert.equal(notifications.length, 1);
  assert.match(notifications[0], /muted and not recording.*unmute/);
  assert.equal(elements.get('#toggleMicMute').textContent, 'Unmute microphone');
  await elements.get('#toggleMicMute').onclick();
  assert.deepEqual(actions, [['Webcam', false]]);
  assert.equal(elements.get('#recordingWarning').hidden, true);
  assert.equal(elements.get('#toggleMicMute').textContent, 'Mute microphone');
});

test('muted pill appears only on recording attempts, expires, and serializes unmute', async () => {
  const { api, elements, expirePill } = renderer();
  const flags = [];
  let active = 0, maximumActive = 0;
  api.setup({
    fs: { writeFile: async (_path, value) => { active++; maximumActive = Math.max(maximumActive, active); await Promise.resolve(); flags.push(value); active--; } },
    app: { setMicrophoneMuted: async () => ({ name: 'Webcam', muted: false, level: 1 }) },
    notification: { show: async () => { throw new Error('Desktop notifications must not be required'); } }
  }, 'Webcam');
  api.onHold('micstate|{"name":"Webcam","muted":true,"level":1}', 'unused');
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'idle');
  await api.start(true);
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'muted');
  api.onHold('micstate|{"name":"Webcam","muted":true,"level":1}', 'unused');
  expirePill();
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'idle');
  assert.equal(elements.get('#recordingWarning').hidden, false);
  api.onHold('recorderr|Selected microphone is muted and not recording: Webcam', 'unused');
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'muted');
  await elements.get('#toggleMicMute').onclick();
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'idle');
  assert.equal(maximumActive, 1);
});

test('muting from Home does not show the recording pill', async () => {
  const { api, elements } = renderer(), flags = [];
  api.setup({
    fs: { writeFile: async (_path, value) => flags.push(value) },
    app: { setMicrophoneMuted: async () => ({ name: 'Webcam', muted: true, level: 1 }) }
  }, 'Webcam');
  api.onHold('micstate|{"name":"Webcam","muted":false,"level":1}', 'unused');
  await elements.get('#toggleMicMute').onclick();
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'idle');
  assert.match(elements.get('#micStatus').textContent, /MUTED/);
});

test('failed unmute reports the error on Home without showing a recording pill', async () => {
  const { api, elements } = renderer(), flags = [];
  api.setup({
    fs: { writeFile: async (_path, value) => flags.push(value) },
    app: { setMicrophoneMuted: async () => { throw new Error('Windows rejected unmute'); } }
  }, 'Webcam');
  api.onHold('micstate|{"name":"Webcam","muted":true,"level":1}', 'unused');
  await elements.get('#toggleMicMute').onclick();
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'idle');
  assert.match(elements.get('#recordingReason').textContent, /Windows rejected unmute/);
});

test('reusable styles preserve templates, custom instructions, deletion and persistence', async () => {
  const { api, elements } = renderer();
  assert.equal(typeof api.createStyle, 'function');
  const raw = api.createStyle('Reusable raw', 'raw', '');
  const custom = api.createStyle('Brief', 'custom', 'Write briefly.');
  assert.equal(custom.custom, 'Write briefly.');
  assert.throws(() => api.createStyle('brief', 'chat', ''), /already exists/);
  api.restore(JSON.parse(JSON.stringify(api.state())));
  assert.equal(api.modes().find(m => m.id === raw.id).base, 'raw');
  api.deleteStyle(custom.id);
  assert.equal(api.modes().some(m => m.id === custom.id), false);
  assert.notEqual(api.state().cfg.mode, custom.id);
  assert.equal(api.state().styles.find(m => m.id === custom.id).custom, 'Write briefly.');
  api.state().cfg.mode = raw.id;
  api.state().cfg.autoPaste = false;
  await api.finish('exact raw words', 1);
  assert.equal(api.state().hist[0].out, 'exact raw words');
  assert.equal(api.state().hist[0].mode, raw.id);
  api.createStyle('<img src=x onerror="alert(1)">', 'clean', '');
  for (const selector of ['#chips', '#modes']) {
    assert.equal(elements.get(selector).innerHTML.includes('<img'), false);
    assert.match(elements.get(selector).innerHTML, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  }
});

test('each shortcut pins its selected style from key down through completion', async () => {
  for (const [group, mode] of [[0, 'email'], [1, 'chat']]) {
    const { api, elements } = renderer();
    api.state().cfg.twoBindings = true;
    api.state().cfg.aiClean = false;
    api.state().cfg.autoPaste = false;
    api.onHold('DOWN|' + group, 'unused');
    assert.match(elements.get('#live').textContent, new RegExp(group ? 'Chat' : 'Email'));
    api.state().cfg.mode = 'raw';
    await api.finish('we should send this update', 2);
    assert.equal(api.state().hist[0].mode, mode);
    assert.equal(api.state().hist[0].out, require('./tone.js').fallbackFormat('we should send this update', mode));
  }
});

test('recording pill color follows the shortcut even when both use the same style', async () => {
  for (const [group, expected] of [[0, 'rec'], [1, 'rec2']]) {
    const { api } = renderer(), flags = [];
    api.setup({ fs: { writeFile: async (_path, value) => flags.push(value) } });
    Object.assign(api.state().cfg, { twoBindings: true, bindingStyle1: 'chat', bindingStyle2: 'chat' });
    api.onHold('DOWN|' + group, 'unused');
    api.state().cfg.mode = 'raw';
    await api.waitFlags();
    assert.equal(flags[flags.length - 1], expected);
  }
});

test('queued second shortcut gives a wait-to-speak cue without claiming to record', async () => {
  const { api, elements } = renderer(), flags = [];
  let release;
  const reading = new Promise(resolve => { release = resolve; });
  api.setup({
    fs: { writeFile: async (_path, value) => flags.push(value), readFile: async () => reading },
    childProcess: { exec: async () => ({ code: 0, stdout: JSON.stringify({ text: 'First message.' }) }) }
  });
  Object.assign(api.state().cfg, { twoBindings: true, aiClean: false, autoPaste: false });
  api.onHold('DOWN|0', 'unused');
  const finishing = api.holdProcess('first.wav');
  api.onHold('QUEUED|1', 'unused');
  await api.waitFlags();
  assert.equal(api.phase(), 'busy');
  assert.equal(flags[flags.length - 1], 'busy');
  assert.match(elements.get('#live').textContent, /Next: Chat.*speak when the green recording pill/);
  api.onHold('queuecancel', 'unused');
  assert.doesNotMatch(elements.get('#live').textContent, /Next:/);
  release(wav(1000));
  await finishing;
  api.onHold('DOWN|1', 'unused');
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'rec2');
  assert.match(elements.get('#live').textContent, /Style: Chat/);
});

test('enabling the second shortcut activates its own style without changing the first', async () => {
  const { api, elements } = renderer();
  api.bindSettings();
  assert.equal(elements.get('#shortcut2State').textContent, 'Inactive');
  assert.equal(elements.get('#bindingStyle2').disabled, true);
  elements.get('#twoBindings').checked = true;
  elements.get('#twoBindings').onchange();
  assert.equal(elements.get('#shortcut2State').textContent, 'Active');
  assert.equal(elements.get('#bindingStyle2').disabled, false);
  assert.equal(elements.get('#bindingStyle1Field').hidden, false);
  elements.get('#bindingStyle2').value = 'raw';
  elements.get('#bindingStyle2').onchange();
  assert.equal(api.state().cfg.bindingStyle1, 'email');
  assert.equal(api.state().cfg.bindingStyle2, 'raw');
  api.state().cfg.aiClean = false;
  api.state().cfg.autoPaste = false;
  api.onHold('DOWN|1', 'unused');
  await api.finish('exact second shortcut words', 2);
  assert.equal(api.state().hist[0].mode, 'raw');
  assert.equal(api.state().hist[0].out, 'exact second shortcut words');
  elements.get('#twoBindings').checked = false;
  elements.get('#twoBindings').onchange();
  assert.equal(elements.get('#shortcut2State').textContent, 'Inactive');
  assert.equal(elements.get('#bindingStyle2').disabled, true);
  assert.equal(elements.get('#bindingStyle1Field').hidden, true);
});

test('identical and subset shortcuts are rejected, but a shared modifier is allowed', () => {
  const { api } = renderer();
  assert.equal(api.conflictingKeys(['ControlLeft', 'AltLeft'], ['AltLeft', 'ControlLeft']), true);
  assert.equal(api.conflictingKeys(['AltLeft'], ['ControlLeft', 'AltLeft']), true);
  assert.equal(api.conflictingKeys(['ControlLeft', 'AltLeft'], ['ShiftLeft', 'ControlLeft', 'AltLeft']), true);
  assert.equal(api.conflictingKeys(['ControlLeft', 'AltLeft'], ['ShiftLeft', 'AltLeft']), false);
});

test('button recording reserves and releases the shortcut listener', async () => {
  const { api, context } = renderer();
  const messages = [];
  let send;
  const process = {
    stdout: { on: (_event, callback) => { send = callback; callback('micstate|{"name":"Webcam","muted":false,"level":1}\nready\n'); } },
    stderr: { on() {} }, on() {}, kill: async () => {},
    stdin: { write: async message => { messages.push(message); } }
  };
  api.state().cfg.engine = 'local';
  api.setup({ fs: { writeFile: async () => {} }, childProcess: { spawn: () => process } });
  let microphoneStarted = false;
  context.navigator.mediaDevices = { getUserMedia: async () => { microphoneStarted = true; return { getTracks: () => [{ stop() {} }] }; } };
  context.AudioContext = class {
    constructor() { this.sampleRate = 16000; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { fftSize: 1024, getByteTimeDomainData(data) { data.fill(128); } }; }
    async close() {}
  };
  assert.equal(await api.startWatcher(), true);
  const starting = api.start(true);
  await Promise.resolve();
  assert.equal(microphoneStarted, false);
  assert.equal(api.phase(), 'busy');
  assert.equal(messages[messages.length - 1], 'R:reserve\n');
  send('reserved\n');
  await starting;
  assert.equal(microphoneStarted, true);
  assert.equal(api.phase(), 'rec');
  assert.equal(messages[messages.length - 1], 'R:busy\n');
  await api.stop();
  assert.equal(api.phase(), 'idle');
  assert.equal(messages[messages.length - 1], 'R:idle\n');
});

test('a shortcut winning button reservation remains active and its result is acknowledged', async () => {
  const { api, context } = renderer();
  let send, microphoneStarted = false;
  const messages = [];
  const process = {
    stdout: { on: (_event, callback) => { send = callback; callback('micstate|{"name":"Webcam","muted":false,"level":1}\nready\n'); } },
    stderr: { on() {} }, on() {}, kill: async () => {},
    stdin: { write: async message => { messages.push(message); if (message === 'R:reserve\n') send('DOWN|0\nreserveerr\n'); } }
  };
  api.state().cfg.engine = 'local';
  api.setup({ fs: { writeFile: async () => {}, readFile: async () => wav(2) }, childProcess: { spawn: () => process } });
  context.navigator.mediaDevices = { getUserMedia: async () => { microphoneStarted = true; } };
  await api.startWatcher();
  await api.start(true);
  assert.equal(microphoneStarted, false);
  assert.equal(api.phase(), 'rec');
  await api.holdProcess('test.wav');
  assert.equal(api.phase(), 'idle');
  assert.equal(messages[messages.length - 1], 'R:idle\n');
});

test('reconnecting and initializing the pill cannot overwrite a newer recording state', async () => {
  const { api, elements } = renderer();
  let prepared, preparing;
  const writing = new Promise(resolve => { prepared = resolve; });
  const started = new Promise(resolve => { preparing = resolve; });
  const flags = [];
  const process = { stdout: { on: (_event, callback) => callback('micstate|{"name":"Webcam","muted":false,"level":1}\nready\n') }, stderr: { on() {} }, on() {}, kill: async () => {} };
  api.setup({
    fs: { writeFile: async (path, value) => { if (path.endsWith('overlay.ps1')) { preparing(); await writing; } else if (path.endsWith('state.flag')) flags.push(value); } },
    childProcess: { spawn: () => process }
  });
  const opening = elements.get('#reconnectMic').onclick();
  await started;
  api.onHold('DOWN|0', 'unused');
  prepared();
  await opening;
  await api.waitFlags();
  assert.equal(flags[flags.length - 1], 'rec');
});
