const test = require('node:test');
const assert = require('node:assert/strict');
const tone = require('./tone.js');

test('Notes is removed and the remaining modes are unique', () => {
  assert.deepEqual(tone.MODES.map(m => m.id), ['clean', 'email', 'chat', 'prompt', 'custom', 'raw']);
});

test('cleanup prompts include the selected tone and custom instruction', () => {
  const text = 'Please send the report tomorrow';
  const email = tone.buildCleanupPrompt(text, 'email', '', 'Report');
  const chat = tone.buildCleanupPrompt(text, 'chat', '', 'Report');
  const custom = tone.buildCleanupPrompt(text, 'custom', 'Make it terse and direct.', 'Report');

  assert.match(email, /Tone mode: Email/);
  assert.match(chat, /Tone mode: Chat/);
  assert.match(custom, /Tone mode: Custom/);
  assert.match(custom, /Make it terse and direct/);
  assert.notEqual(email, chat);
});

test('cleanup prompt keeps line-break and self-correction rules ahead of the dictated text', () => {
  const p = tone.buildCleanupPrompt('first line [[NL]] second', 'chat', '', '', 'Keep the tokens [[NL]] and [[NP]] exactly as written.');
  assert.ok(p.indexOf('Keep the tokens [[NL]]') > -1);
  assert.ok(p.indexOf('Keep the tokens [[NL]]') < p.indexOf('Dictated text:'));
});

test('fallback formatting produces distinct output for each tone', () => {
  const text = 'um this is the update and it needs to be sent';
  const clean = tone.fallbackFormat(text, 'clean');
  const email = tone.fallbackFormat(text, 'email');
  const chat = tone.fallbackFormat(text, 'chat');
  const prompt = tone.fallbackFormat(text, 'prompt');
  const raw = tone.fallbackFormat(text, 'raw');

  assert.equal(clean, 'This is the update and it needs to be sent.');
  assert.notEqual(clean, email);
  assert.notEqual(clean, chat);
  assert.notEqual(clean, prompt);
  assert.equal(raw, text);
  assert.equal(prompt.includes('1. '), true);
});
