import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { report, p95, summarize, windows } from './metrics.js';
import { end, minute, makeReplay, providers } from './replay.js';
import { dashboardServer } from './server.js';

const rows = makeReplay();
const fixture = (at, outcome = 'quoted', duration = 250, provider = 'Cedar') => ({
  at,
  outcome,
  duration,
  provider,
});

test('one attempt, one outcome, two distinct rate denominators', () => {
  const m = summarize(
    ['quoted', 'quoted', 'eligibility', 'coverage', 'upstream'].map((outcome) =>
      fixture(end - 1, outcome),
    ),
  );
  assert.equal(m.total, 5);
  assert.equal(m.availability, 80);
  assert.equal(m.declineRate, 50);
  assert.equal(m.declined, 2);
  assert.equal(m.failed, 1);
  assert.equal(m.quoted, 2);
  assert.equal(
    m.reasons.reduce((sum, row) => sum + row.count, 0),
    m.total - m.quoted,
  );
});

test('all declined, all failed and no traffic have different meanings', () => {
  const business = summarize([fixture(end - 1, 'eligibility')]);
  assert.equal(business.availability, 100);
  assert.equal(business.declineRate, 100);
  const timeout = summarize([fixture(end - 1, 'timeout', 3000)]);
  assert.equal(timeout.availability, 0);
  assert.equal(timeout.declineRate, null);
  assert.equal(timeout.p95, 3000);
  const empty = summarize([]);
  assert.equal(empty.p95, null);
  assert.equal(empty.availability, null);
  assert.equal(empty.declineRate, null);
});

test('nearest-rank percentile handles ties and does not mutate caller input', () => {
  const samples = [3000, ...Array(19).fill(10)];
  assert.equal(p95(samples), 10);
  assert.equal(samples[0], 3000);
  assert.equal(p95([3000, ...samples]), 3000);
  assert.equal(p95([0]), 0);
  assert.equal(p95([]), null);
});

test('the network percentile uses the complete population rather than averaging per-provider values', () => {
  const observations = Array.from({ length: 99 }, () => fixture(end - 1));
  observations.push(fixture(end - 1, 'timeout', 3000, 'Maple'));
  assert.equal(report(observations, 3, 'all').current.p95, 250);
  assert.equal(report(observations, 3, 'Maple').current.p95, 3000);
});

test('intervals include the start, exclude the end and preserve empty buckets', () => {
  const start = end - 180 * minute;
  const timestamps = [
    start - 180 * minute - 1,
    start - 180 * minute,
    start - 1,
    start,
    start + 5 * minute,
    end - 1,
    end,
  ];
  const result = report(
    timestamps.map((t) => fixture(t)),
    3,
    'all',
  );
  assert.equal(result.previous.total, 2);
  assert.equal(result.current.total, 3);
  assert.equal(result.trend[0].total, 1);
  assert.equal(result.trend[1].total, 1);
  assert.equal(result.trend[2].p95, null);
  assert.equal(result.trend.at(-1).total, 1);
});

test('invalid rows cannot silently count as provider outages', () => {
  assert.throws(() => summarize([fixture(end - 1, 'unknown')]), /Unknown outcome/);
  for (const value of [NaN, -1, Infinity])
    assert.throws(() => summarize([fixture(end - 1, 'quoted', value)]), /Invalid elapsed/);
  assert.throws(() => report([fixture(NaN)], 3, 'all'), /Invalid attempt/);
  assert.throws(() => report([fixture(end - 1, 'quoted', 100, 'Fiction')], 3, 'all'), /Invalid attempt/);
  assert.throws(() => report([], 4, 'Cedar'), /Invalid filter/);
});

test('every range reconciles with its buckets, baseline and scoped provider rows', () => {
  for (const [hours, width] of windows) {
    const aggregate = report(rows, hours, 'all');
    assert.equal(aggregate.trend.length * width, hours * 60);
    const individual = providers.map((p) => report(rows, hours, p));
    for (const count of ['total', 'failed', 'declined', 'quoted']) {
      assert.equal(
        aggregate.current[count],
        aggregate.trend.reduce((sum, r) => sum + r[count], 0),
      );
      assert.equal(
        aggregate.current[count],
        individual.reduce((sum, r) => sum + r.current[count], 0),
      );
      assert.equal(
        aggregate.previous[count],
        individual.reduce((sum, r) => sum + r.previous[count], 0),
      );
    }
    for (const single of individual) {
      assert.deepEqual(single.providers, aggregate.providers);
      const { name, ...providerMetrics } = aggregate.providers.find((p) => p.name === single.provider);
      assert.equal(name, single.provider);
      assert.deepEqual(single.current, providerMetrics);
    }
  }
});

test('replay is deterministic with a slow provider and a separate decline spike', () => {
  assert.equal(rows.length, 90547);
  assert.deepEqual(makeReplay().slice(-10), rows.slice(-10));
  const result = report(rows, 6, 'all');
  assert.deepEqual(
    [
      result.current.total,
      result.current.quoted,
      result.current.failed,
      result.current.declined,
      result.current.p95,
    ],
    [15058, 14106, 244, 708, 648],
  );
  const cedar = report(rows, 6, 'Cedar'),
    maple = report(rows, 6, 'Maple');
  assert.ok(cedar.current.availability < 98);
  assert.equal(cedar.current.failed, 120);
  assert.ok(cedar.current.p95 > 1500);
  assert.ok(maple.current.availability > 99);
  assert.ok(maple.current.declineRate > 9);
  assert.ok(Math.max(...maple.trend.map((r) => r.declineRate)) > 50);
});

async function start(t) {
  const server = dashboardServer(rows);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options);
}

test('HTTP exposes only static assets and bounded aggregates', async (t) => {
  const request = await start(t);
  for (const path of ['/', '/dashboard.js', '/style.css']) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).length > 100);
  }
  assert.equal((await request('/server.js')).status, 404);
  assert.equal((await request('/api/metrics', { method: 'POST' })).status, 405);
  for (const suffix of [
    '?hours=48',
    '?provider=NotFound',
    '?hours=6&hours=3',
    '?scope=all',
    '?provider=',
  ]) {
    assert.equal((await request('/api/metrics' + suffix)).status, 400);
  }
});

test('cached results stay isolated by both scope and time range', async (t) => {
  const request = await start(t);
  for (const [hours, scope] of [
    [6, 'Cedar'],
    [3, 'Maple'],
    [6, 'Maple'],
    [6, 'Cedar'],
  ]) {
    const response = await request('/api/metrics?provider=' + scope + '&hours=' + hours);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload, report(rows, hours, scope));
    assert.equal(Object.hasOwn(payload, 'attempts'), false);
  }
});
