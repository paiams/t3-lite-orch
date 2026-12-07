function range(text, start, end) {
  const a = text.indexOf(start), b = text.indexOf(end);
  if (a === -1 && b === -1) return null;
  if (a < 0 || b < a || text.indexOf(start, a + start.length) >= 0 || text.indexOf(end, b + end.length) >= 0) {
    throw Error('Incomplete, reversed or duplicate marker block');
  }
  return [a, b + end.length];
}

export function upsertMarkerBlock(text, block, start, end) {
  text ??= '';
  const old = range(text, start, end);
  block = block.trim();
  if (!range(block, start, end)) block = [start, block, end].join('\n');
  const prefix = text.replace(/(?:\r?\n)+$/, '');
  const merged = old
    ? text.slice(0, old[0]) + block + text.slice(old[1])
    : (prefix ? prefix + '\n\n' : '') + block;
  const content = merged.replace(/(?:\r?\n)+$/, '') + '\n';
  return { content, action: !old ? 'created' : content === text ? 'unchanged' : 'updated' };
}

export function extractMarkerBlock(text, start, end) {
  text ??= '';
  const old = range(text, start, end);
  return old ? text.slice(old[0], old[1]) : null;
}

export function removeMarkerBlock(text, start, end) {
  text ??= '';
  const old = range(text, start, end);
  if (!old) return { content: text, removed: false };
  const before = text.slice(0, old[0]).replace(/(?:\r?\n){2}$/, '\n');
  const after = text.slice(old[1]).replace(/^\r?\n/, '');
  return { content: before + after, removed: true };
}
