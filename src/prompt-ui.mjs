import { emitKeypressEvents } from 'node:readline';

export async function selectOne({
  title,
  hint = 'Use ↑/↓ to move, Enter to confirm, Esc to cancel',
  options,
  initialValue,
  maxVisible = 12,
  stdin = process.stdin,
  stdout = process.stdout,
}) {
  if (options.length === 0) throw new Error('Options must not be empty');
  const start = Math.max(0, options.findIndex(({ value }) => value === initialValue));
  return runPrompt({ title, hint, options, start, maxVisible, stdin, stdout });
}

export async function selectMany({
  title,
  hint = 'Use ↑/↓ to move, Space to toggle, Enter to confirm, Esc to cancel',
  options,
  initialValues = [],
  allowEmpty = true,
  maxVisible = 12,
  stdin = process.stdin,
  stdout = process.stdout,
}) {
  if (options.length === 0) {
    if (!allowEmpty) throw new Error('Options must not be empty');
    return [];
  }
  const initial = new Set(initialValues);
  const checked = new Set(options.map(({ value }) => value).filter((value) => initial.has(value)));
  return runPrompt({ title, hint, options, checked, allowEmpty, maxVisible, stdin, stdout });
}

function fitLine(line, columns) {
  const text = line.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
  if (!columns) return text;
  // shortcut: non-ASCII characters reserve two cells, use terminal cell widths if exact truncation matters
  let cells = 0;
  let visible = '';
  for (const character of text) {
    cells += character.codePointAt(0) < 128 ? 1 : 2;
    if (cells >= columns) break;
    visible += character;
  }
  return visible;
}

async function runPrompt({
  title, hint, options, start = 0, checked, allowEmpty, maxVisible, stdin, stdout,
}) {
  const wasRaw = Boolean(stdin.isRaw);
  const wasFlowing = stdin.readableFlowing === true;
  const canSetRaw = typeof stdin.setRawMode === 'function';
  let active = start;
  let offset = 0;
  let lineCount = 0;
  let warning = false;
  let settled = false;
  let onKey;
  let onEnd;
  let onError;

  const clearFrame = () => lineCount
    ? '\r\x1b[2K' + '\x1b[1A\x1b[2K'.repeat(lineCount - 1)
    : '';

  function render() {
    const availableRows = stdout.rows ? stdout.rows - 5 : options.length;
    const visible = Math.max(1, Math.min(Math.floor(maxVisible) || 1, availableRows));
    offset = Math.max(0, active - visible + 1, Math.min(active, offset, options.length - visible));
    const end = Math.min(offset + visible, options.length);
    const lines = [title, hint].filter(Boolean);
    if (offset > 0) lines.push('  ↑ more');
    for (let index = offset; index < end; index += 1) {
      const { value, label, detail } = options[index];
      const pointer = index === active ? '> ' : '  ';
      const checkbox = checked ? (checked.has(value) ? '[x] ' : '[ ] ') : '';
      lines.push(pointer + checkbox + label + (detail ? ` — ${detail}` : ''));
    }
    if (end < options.length) lines.push('  ↓ more');
    if (warning) lines.push('Select at least one option.');
    stdout.write(clearFrame() + lines.map((line) => fitLine(line, stdout.columns)).join('\r\n'));
    lineCount = lines.length;
  }

  try {
    return await new Promise((resolve, reject) => {
      function finish(value) {
        settled = true;
        resolve(value);
      }
      onEnd = () => finish(null);
      onError = (error) => {
        settled = true;
        reject(error);
      };
      onKey = (_text, { name, ctrl } = {}) => {
        if (settled) return;
        if (name === 'escape' || (ctrl && name === 'c')) return finish(null);
        if (ctrl) return;
        try {
          if (name === 'up' || name === 'k') {
            active = (active + options.length - 1) % options.length;
          } else if (name === 'down' || name === 'j') {
            active = (active + 1) % options.length;
          } else if (name === 'space' && checked) {
            const { value } = options[active];
            if (!checked.delete(value)) checked.add(value);
            warning = false;
          } else if (name === 'return' || name === 'enter') {
            if (!checked) return finish(options[active].value);
            if (allowEmpty || checked.size > 0) {
              return finish(options.filter(({ value }) => checked.has(value)).map(({ value }) => value));
            }
            warning = true;
          } else {
            return;
          }
          render();
        } catch (error) {
          onError(error);
        }
      };

      if (stdin.readableEnded || stdin.destroyed) return finish(null);
      emitKeypressEvents(stdin);
      stdin.on('keypress', onKey);
      stdin.on('end', onEnd);
      stdin.on('close', onEnd);
      stdin.on('error', onError);
      if (canSetRaw) stdin.setRawMode(true);
      stdout.write('\x1b[?25l\r\n');
      render();
      stdin.resume?.();
    });
  } finally {
    stdin.removeListener('keypress', onKey);
    stdin.removeListener('end', onEnd);
    stdin.removeListener('close', onEnd);
    stdin.removeListener('error', onError);
    try {
      stdout.write(clearFrame() + '\x1b[?25h');
    } finally {
      try {
        if (canSetRaw) stdin.setRawMode(wasRaw);
      } finally {
        if (!wasFlowing) stdin.pause?.();
      }
    }
  }
}
