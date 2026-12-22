// Keep the terminator with its line. A final newline changes the last line
// and never creates a phantom empty line at the end of the file.
function lines(text) {
  const parts = text.match(/[^\r\n]*(?:\r\n?|\n|$)/g);
  parts.pop(); // Empty match at the end.
  return parts;
}

const maxEdits = 192;
const maxRows = 240;
const context = 3;

// Myers' shortest edit path. Each diagonal keeps its furthest position and
// a linked edit history. Bound both the frontier and the work spent matching
// repeated lines, so a wholesale rewrite never needs a quadratic matrix.
function editsFor(old, next, start, endOld, endNew) {
  if (Math.abs(endOld - endNew) > maxEdits) return null;
  const frontier = new Map([[1, { x: start, history: null }]]);
  let budget = 1_000_000;
  for (let distance = 0; distance <= maxEdits; distance++) {
    for (let k = -distance; k <= distance; k += 2) {
      const left = frontier.get(k - 1);
      const above = frontier.get(k + 1);
      const remove = k !== -distance && (k === distance || left.x >= above.x);
      const prev = remove ? left : above;
      let x = prev.x + Number(remove);
      let y = x - k;
      const history = distance ? { at: prev.x, remove, previous: prev.history } : null;
      while (x < endOld && y < endNew) {
        budget -= 1 + old[x].length;
        if (budget < 0) return null;
        if (old[x] !== next[y]) break;
        x++;
        y++;
      }
      if (x === endOld && y === endNew) {
        const edits = [];
        for (let item = history; item; item = item.previous) {
          edits.push({
            at: item.at,
            remove: Number(item.remove),
            add: Number(!item.remove),
          });
        }
        return edits.reverse();
      }
      frontier.set(k, { x, history });
    }
  }
  return null;
}

export function lineDiff(before = '', after = '', page = 0) {
  const diff = { rows: [], added: 0, removed: 0, coarse: false, pages: 1 };
  if (before === after) return diff;
  const old = lines(before);
  const next = lines(after);
  let start = 0,
    endOld = old.length,
    endNew = next.length;
  while (start < endOld && old[start] === next[start]) start++;
  while (endOld > start && endNew > start && old[endOld - 1] === next[endNew - 1]) {
    endOld--;
    endNew--;
  }
  let edits;
  if (start < endOld && start < endNew) {
    edits = editsFor(old, next, start, endOld, endNew);
    diff.coarse = !edits;
  }
  // Entirely inserted/deleted sections and edits over budget are one block.
  edits ??= [{ at: start, remove: endOld - start, add: endNew - start }];

  // Materialize only the requested page. Even a 100 KB file of blank
  // lines needs no more than maxRows DOM rows, with totals for the full file.
  const offset = page * maxRows;
  let i = 0,
    j = 0,
    rowCount = 0;
  function emit(kind, count) {
    const first = Math.max(0, offset - rowCount);
    const limit = Math.min(count, offset + maxRows - rowCount);
    for (let n = first; n < limit; n++) {
      diff.rows.push({
        kind,
        oldLine: kind === 'add' ? null : i + n + 1,
        newLine: kind === 'remove' ? null : j + n + 1,
        text: kind === 'add' ? next[j + n] : old[i + n],
      });
    }
    rowCount += count;
    if (kind !== 'add') i += count;
    if (kind !== 'remove') j += count;
  }
  function unchanged(count, last = false) {
    const head = i || j ? context : 0;
    const tail = last ? 0 : context;
    if (count <= head + tail + 1) return emit('same', count);
    emit('same', head);
    const hidden = count - head - tail;
    if (rowCount >= offset && rowCount < offset + maxRows) diff.rows.push({ kind: 'gap', hidden });
    rowCount++;
    i += hidden;
    j += hidden;
    emit('same', tail);
  }
  for (const { at, add, remove } of edits) {
    unchanged(at - i);
    diff.removed += remove;
    diff.added += add;
    emit('remove', remove);
    emit('add', add);
  }
  unchanged(old.length - i, true);
  diff.pages = Math.ceil(rowCount / maxRows);
  return diff;
}
