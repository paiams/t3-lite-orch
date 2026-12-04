import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { selectMany, selectOne } from '../src/prompt-ui.mjs';

const options = [
  { value: 'a', label: 'Alpha', detail: 'first option' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
];

function terminal({ raw = false, flowing = false } = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const rawModes = [];
  stdin.isRaw = raw;
  stdin.setRawMode = (mode) => {
    rawModes.push(mode);
    stdin.isRaw = mode;
  };
  if (flowing) stdin.resume();

  const writes = [];
  stdout.on('data', (chunk) => writes.push(chunk.toString()));
  return {
    stdin,
    stdout,
    rawModes,
    writes,
    frame: () => writes.at(-1),
    type: (input) => stdin.write(input),
  };
}

function assertClean(tty, { raw = false, flowing = false } = {}) {
  assert.deepEqual(tty.rawModes, [true, raw]);
  assert.equal(tty.stdin.readableFlowing, flowing);
  assert.equal(tty.stdin.listenerCount('keypress'), 0);
  assert.equal(tty.stdin.listenerCount('end'), 0);
  assert.equal(tty.stdin.listenerCount('close'), 0);
  assert.equal(tty.stdin.listenerCount('error'), 0);
  assert.match(tty.writes.join(''), /\x1b\[\?25l/);
  assert.match(tty.writes.join(''), /\x1b\[\?25h/);
}

test('selectOne honors the initial value, wraps in both directions, and confirms', async () => {
  const tty = terminal();
  const result = selectOne({ title: 'Choose one', options, initialValue: 'b', ...tty });
  assert.match(tty.frame(), /> Beta/);
  assert.match(tty.frame(), /Alpha.*first option/);
  tty.type('\x1b[A');
  assert.match(tty.frame(), /> Alpha/);
  tty.type('k');
  assert.match(tty.frame(), /> Gamma/);
  tty.type('\x1b[B');
  assert.match(tty.frame(), /> Alpha/);
  tty.type('j\r');
  assert.equal(await result, 'b');
  assertClean(tty);
});

test('selectOne cancels on Escape and restores a previously raw, flowing input', async () => {
  const tty = terminal({ raw: true, flowing: true });
  const result = selectOne({ title: 'Choose one', options, ...tty });
  tty.type('\x1b');
  assert.equal(await result, null);
  assertClean(tty, { raw: true, flowing: true });
});

test('selectMany drops invalid initial values and confirms toggles in option order', async () => {
  const tty = terminal();
  const result = selectMany({
    title: 'Choose several', options, initialValues: ['c', 'missing', 'a'], ...tty,
  });
  assert.match(tty.frame(), /\[x\] Alpha/);
  assert.match(tty.frame(), /\[ \] Beta/);
  tty.type(' k j j \r');
  assert.deepEqual(await result, ['a', 'b']);
  assertClean(tty);
});

test('selectMany keeps the prompt open when Enter would confirm an invalid empty selection', async () => {
  const tty = terminal();
  const result = selectMany({ title: 'Choose several', options, allowEmpty: false, ...tty });
  tty.type('\r');
  assert.match(tty.frame(), /select at least one/i);
  tty.type(' \r');
  assert.deepEqual(await result, ['a']);
  assertClean(tty);
});

test('selectMany scrolls a 12-item viewport and cancels on Ctrl+C', async () => {
  const tty = terminal();
  const many = Array.from({ length: 15 }, (_, i) => ({
    value: String(i), label: `Item ${i + 1}!`,
  }));
  const result = selectMany({ title: 'Choose several', options: many, ...tty });
  assert.match(tty.frame(), /Item 12!/);
  assert.doesNotMatch(tty.frame(), /Item 13!/);
  assert.match(tty.frame(), /↓ more/);
  tty.type('j'.repeat(12));
  assert.match(tty.frame(), /> \[ \] Item 13!/);
  assert.doesNotMatch(tty.frame(), /Item 1!/);
  assert.match(tty.frame(), /↑ more/);
  tty.type('\x03');
  assert.equal(await result, null);
  assertClean(tty);
});

test('empty option lists settle before touching terminal state', async () => {
  const tty = terminal();
  const args = { title: 'Choose', options: [], ...tty };
  await assert.rejects(selectOne(args), { message: 'Options must not be empty' });
  await assert.rejects(selectMany({ ...args, allowEmpty: false }), Error);
  assert.deepEqual(await selectMany(args), []);
  assert.deepEqual(tty.rawModes, []);
  assert.deepEqual(tty.writes, []);
});

test('a non-TTY stream can confirm without a raw-mode method', async () => {
  const tty = terminal();
  delete tty.stdin.setRawMode;
  const result = selectMany({ title: 'Choose several', options, ...tty });
  tty.type('\r');
  assert.deepEqual(await result, []);
  assert.match(tty.writes.join(''), /\x1b\[\?25h/);
  assert.equal(tty.stdin.listenerCount('keypress'), 0);
  assert.equal(tty.stdin.isPaused(), true);
});

test('an input error rejects and restores terminal state', async () => {
  const tty = terminal();
  const result = selectOne({ title: 'Choose one', options, ...tty });
  const error = new Error('input failed');
  tty.stdin.emit('error', error);
  await assert.rejects(result, error);
  assertClean(tty);
});

test('a redraw failure rejects and restores terminal state', async () => {
  const tty = terminal();
  const result = selectOne({ title: 'Choose one', options, ...tty });
  const write = tty.stdout.write.bind(tty.stdout);
  const error = new Error('output failed');
  tty.stdout.write = (chunk) => {
    if (chunk.includes('Choose one')) throw error;
    return write(chunk);
  };
  tty.type('j');
  await assert.rejects(result, error);
  assertClean(tty);
});
