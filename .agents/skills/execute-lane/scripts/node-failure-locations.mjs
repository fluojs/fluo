// A nonzero command receipt establishes failure. The spec summary identifies
// which source files a proposed upstream repair must actually have changed.
// A cancelled child is not necessarily a timeout (SIGINT, parent abort, ...).
export function nodeFailureLocations(stdout) {
  const log = stdout.replaceAll('\r\n', '\n');
  const sections = log.split(/^✖ failing tests:\n/mu);
  if (sections.length !== 2) return [];
  const [prefix, details] = sections;
  const counts = [...log.matchAll(/^ℹ (fail|cancelled) (\d+)$/gmu)];
  if (counts[0]?.[1] !== 'fail' || counts.length > 2 ||
    (counts.length === 2 && counts[1][1] !== 'cancelled') ||
    counts.some(match => match.index >= prefix.length)) return [];
  const failed = Number(counts[0][2]);
  const cancelled = Number(counts[1]?.[2] ?? 0);
  const records = details.trimStart().split(/(?=^test at )/mu);
  if (records.length !== failed + cancelled || /^test at /mu.test(prefix)) return [];

  // Older failure-only receipts need no additional fields. For cancellations,
  // require the complete reporter summary and one corroborated deadline per
  // cancelled test. Neither a partial stream nor a named timeout test suffices.
  const observed = new Map();
  if (cancelled) {
    const summary = /^ℹ tests (\d+)\nℹ suites \d+\nℹ pass (\d+)\nℹ fail \d+\nℹ cancelled \d+\nℹ skipped (\d+)\nℹ todo (\d+)\nℹ duration_ms \d+(?:\.\d+)?\n+$/mu.exec(prefix);
    if (!summary || summary.index + summary[0].length !== prefix.length ||
      Number(summary[1]) !== Number(summary[2]) + failed + cancelled + Number(summary[3]) + Number(summary[4])) return [];
    for (const [title] of prefix.matchAll(/^✖ .+$/gmu)) {
      observed.set(title, (observed.get(title) ?? 0) + 1);
    }
  }
  const locations = [];
  let timedOut = 0;
  for (const record of records) {
    const [location, title, diagnostic] = record.split('\n', 3);
    const matched = /^test at (.+\.test\.mjs):[1-9]\d*:[1-9]\d*$/u.exec(location);
    if (!matched) return [];
    if (cancelled && (!/^✖ .+ \(\d+(?:\.\d+)?ms\)$/u.test(title) || !diagnostic?.trim())) return [];
    if (/^  'test timed out after [1-9]\d*ms'$/u.test(diagnostic)) {
      const remaining = observed.get(title);
      if (!remaining) return [];
      observed.set(title, remaining - 1);
      timedOut++;
    }
    locations.push(matched[1]);
  }
  return timedOut === cancelled ? locations : [];
}
