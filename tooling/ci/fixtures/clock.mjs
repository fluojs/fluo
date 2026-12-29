// Synthetic milliseconds within one task. The packed server owns production,
// and the whole packed chain runs inside the outer packed-product interval.
export const instant = (offset) => new Date(Date.UTC(2026, 8, 14) + offset).toISOString();

const windows = {
  'ordinary-browser': [100, 110],
  'product-browser': [120, 130],
  'fault-browser': [140, 150],
  'reliability-browser': [160, 170],
  'packed-cold-dev': [100, 130],
  'matrix-dev': [105, 110],
  'matrix-production': [115, 120],
  'packed-product': [200, 400],
  'packed-dev': [250, 260],
  'packed-production-server': [290, 320],
  'packed-production': [300, 310],
  'packed-deployment': [330, 340],
};

export function browserTime(surface) {
  const [start] = windows[surface] ?? [100];
  return { startTime: instant(start + 1), duration: 0.75 };
}

export function captureClock() {
  let outer = 50;
  let inner = 210;
  return (name) => {
    const nested = name.startsWith('packed-product/');
    const label = nested ? name.slice('packed-product/'.length, -'-fixture'.length) : name;
    const cursor = nested ? inner : outer;
    const [start, end] = windows[label] ?? [cursor, cursor + 1];
    if (nested && label !== 'packed-production-server') inner = end;
    if (!nested) outer = end;
    return { startedAt: instant(start), finishedAt: instant(end), duration_ms: end - start };
  };
}
