import { end, minute, providers } from './replay.js';

export const windows = new Map([
  [3, 5],
  [6, 10],
  [24, 30],
]);
export const groups = [
  { key: 'eligibility', kind: 'business', label: 'Eligibility rule' },
  { key: 'coverage', kind: 'business', label: 'Coverage limit' },
  { key: 'timeout', kind: 'technical', label: 'Timeout' },
  { key: 'upstream', kind: 'technical', label: 'Upstream 5xx' },
  { key: 'invalid', kind: 'technical', label: 'Invalid response' },
];

function rate(numerator, denominator) {
  return denominator ? (numerator * 100) / denominator : null;
}

// Sort fresh observations. Percentiles are not additive over time or providers.
export function p95(values) {
  if (!values.length) return null;
  return [...values].sort((a, b) => a - b)[Math.ceil(0.95 * values.length) - 1];
}

export function summarize(attempts) {
  const counts = { quoted: 0, ...Object.fromEntries(groups.map((g) => [g.key, 0])) };
  const elapsed = [];
  for (const row of attempts) {
    if (!Object.hasOwn(counts, row.outcome)) throw new Error('Unknown outcome');
    if (!Number.isFinite(row.duration) || row.duration < 0) throw new Error('Invalid elapsed time');
    counts[row.outcome]++;
    elapsed.push(row.duration);
  }
  const total = attempts.length;
  const declined = counts.eligibility + counts.coverage;
  const valid = counts.quoted + declined;
  return {
    total,
    quoted: counts.quoted,
    declined,
    failed: total - valid,
    availability: rate(valid, total),
    declineRate: rate(declined, valid),
    p95: p95(elapsed),
    reasons: groups.map((g) => ({ ...g, count: counts[g.key] })),
  };
}

export function report(attempts, hours, provider) {
  if (!windows.has(hours) || (provider !== 'all' && !providers.includes(provider)))
    throw new Error('Invalid filter');
  const width = windows.get(hours) * minute;
  const start = end - hours * 60 * minute;
  const previousStart = start - (end - start);
  const selected = (row) => provider === 'all' || row.provider === provider;
  const active = [],
    previous = [];
  const buckets = Array.from({ length: (end - start) / width }, () => []);
  const byProvider = new Map(providers.map((name) => [name, []]));
  for (const row of attempts) {
    if (!Number.isSafeInteger(row.at) || !byProvider.has(row.provider))
      throw new Error('Invalid attempt');
    if (row.at < previousStart || row.at >= end) continue;
    if (row.at < start) {
      if (selected(row)) previous.push(row);
      continue;
    }
    byProvider.get(row.provider).push(row);
    if (!selected(row)) continue;
    active.push(row);
    buckets[Math.floor((row.at - start) / width)].push(row);
  }
  return {
    start,
    end,
    width,
    hours,
    provider,
    current: summarize(active),
    previous: summarize(previous),
    trend: buckets.map((bucket, i) => ({ at: start + i * width, ...summarize(bucket) })),
    // Keep the comparison table in context even after selecting one provider.
    providers: providers.map((name) => ({ name, ...summarize(byProvider.get(name)) })),
  };
}
