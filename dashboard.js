const byId = (id) => document.getElementById(id);
const all = (select) => [...document.querySelectorAll(select)];
const number = (n) => n.toLocaleString('en-US');
const date = (ms, details = false) =>
  new Intl.DateTimeFormat('en-GB', {
    ...(details && { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(ms);
const format = (key, value) => {
  if (value === null) return '—';
  if (key === 'p95') return number(value) + ' ms';
  if (['availability', 'declineRate', 'failureRate'].includes(key)) return value.toFixed(2) + '%';
  return number(value);
};
function element(tag, text, cls = '') {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.textContent = text;
  return node;
}
function svg(tag, attributes = {}, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

let data,
  latest = 0,
  hours = 6,
  provider = 'all',
  series = 'p95',
  sort = 'failed',
  order = -1;
let position = 0,
  points = [],
  unit = 0,
  guide,
  marker;
const colors = { p95: '#4344cc', failureRate: '#bd4b20', declineRate: '#127568' };
const titles = {
  p95: 'P95 latency',
  failureRate: 'Technical failure rate',
  declineRate: 'Business decline rate',
};

async function load() {
  const ticket = ++latest;
  byId('error').hidden = true;
  byId('download').disabled = true;
  byId('report').setAttribute('aria-busy', 'true');
  for (const button of all('[data-hours]'))
    button.setAttribute('aria-pressed', Number(button.dataset.hours) === hours);
  try {
    const res = await fetch('/api/metrics?' + new URLSearchParams({ provider, hours }), {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('Unable to load data');
    const next = await res.json();
    if (ticket !== latest) return;
    data = next;
    data.trend.forEach((row) => {
      row.failureRate = row.total ? (row.failed * 100) / row.total : null;
    });
    if (byId('provider').options.length === 1) {
      for (const row of data.providers) byId('provider').add(new Option(row.name, row.name));
    }
    byId('provider').value = data.provider;
    byId('period').textContent =
      date(data.start, true) +
      ' – ' +
      date(data.end, true) +
      ' UTC · ' +
      (provider === 'all' ? 'All providers' : provider);
    byId('report').hidden = false;
    byId('report').setAttribute('aria-busy', 'false');
    populateMetrics();
    drawMix();
    renderTable();
    selectSeries();
    byId('download').disabled = false;
  } catch {
    if (ticket !== latest) return;
    byId('report').hidden = true;
    byId('period').textContent = 'Replay unavailable';
    byId('error').hidden = false;
  }
}

function comparison(key, now, prior) {
  if (now === null || prior === null) return element('span', 'No baseline');
  const delta = now - prior;
  const amount =
    key === 'total'
      ? number(Math.abs(delta))
      : key === 'p95'
        ? Math.abs(delta) + ' ms'
        : Math.abs(delta).toFixed(2) + ' pp';
  const direction = delta === 0 ? '' : delta > 0 ? '↑ ' : '↓ ';
  // Increased volume or declines alone do not establish an operational failure.
  let color = '';
  if (delta && key === 'availability') color = delta > 0 ? 'improvement' : 'regression';
  if (delta && key === 'p95') color = delta < 0 ? 'improvement' : 'regression';
  return element('b', direction + amount, color);
}
function populateMetrics() {
  const metrics = byId('metrics');
  metrics.replaceChildren();
  for (const [key, label] of [
    ['total', 'API attempts'],
    ['availability', 'Availability'],
    ['p95', 'P95 latency'],
    ['declineRate', 'Business decline rate'],
  ]) {
    const section = element('div', '');
    const change = element('small', '');
    change.append(
      comparison(key, data.current[key], data.previous[key]),
      ' vs prior ' + data.hours + 'h',
    );
    section.append(element('h2', label), element('strong', format(key, data.current[key])), change);
    metrics.append(section);
  }
}

function drawMix() {
  const { declined, failed, reasons } = data.current;
  const total = declined + failed;
  byId('unquoted').textContent = number(total) + ' total';
  const groups = byId('breakdown');
  groups.replaceChildren();
  for (const [key, title, count] of [
    ['business', 'Business declines', declined],
    ['technical', 'Technical failures', failed],
  ]) {
    const block = element('div', '', key);
    const heading = element('h3', title);
    heading.append(element('b', number(count)));
    block.append(heading);
    for (const item of reasons.filter((row) => row.kind === key)) {
      const row = element('div', '', 'reason');
      const bar = svg('svg', { viewBox: '0 0 100 7', preserveAspectRatio: 'none', 'aria-hidden': true });
      bar.append(
        svg('rect', { width: 100, height: 7, rx: 2, fill: '#eeedf1' }),
        svg('rect', {
          width: total ? (item.count * 100) / total : 0,
          height: 7,
          rx: 2,
          fill: 'currentColor',
        }),
      );
      row.append(element('span', item.label), bar, element('span', number(item.count)));
      block.append(row);
    }
    groups.append(block);
  }
  groups.append(element('p', 'Bar length shows the share of all unquoted attempts.', 'hint'));
}

function renderTable() {
  const body = byId('ranking');
  body.replaceChildren();
  for (const button of all('[data-sort]')) {
    const selected = button.dataset.sort === sort;
    button.parentElement.removeAttribute('aria-sort');
    if (selected)
      button.parentElement.setAttribute('aria-sort', order === 1 ? 'ascending' : 'descending');
  }
  const rows = [...data.providers].sort((a, b) => {
    if (a[sort] === null || b[sort] === null) return Number(a[sort] === null) - Number(b[sort] === null);
    return (
      order * (sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort]) ||
      a.name.localeCompare(b.name)
    );
  });
  byId('reset').disabled = data.provider === 'all';
  for (const row of rows) {
    const tr = element('tr', '');
    const name = element('th', '');
    name.scope = 'row';
    const button = element('button', row.name);
    button.setAttribute('aria-label', row.name);
    button.setAttribute('aria-pressed', data.provider === row.name);
    button.onclick = () => setProvider(row.name);
    name.append(button);
    tr.append(name);
    for (const key of ['total', 'availability', 'p95', 'failed', 'declineRate', 'quoted']) {
      const td = element('td', format(key, row[key]));
      if (
        (key === 'availability' && row[key] !== null && row[key] < 98) ||
        (key === 'p95' && row[key] > 1000)
      )
        td.className = 'regression';
      tr.append(td);
    }
    body.append(tr);
  }
}

function selectSeries() {
  for (const button of all('[data-key]'))
    button.setAttribute('aria-pressed', button.dataset.key === series);
  if (!data) return;
  // Open the selected view on its worst bucket. Mouse and keyboard can inspect every point.
  const values = data.trend.map((row) => row[series] ?? -1);
  position = values.indexOf(Math.max(...values));
  drawTrend();
}
const startX = 46;
function drawTrend() {
  if (!data || byId('report').hidden) return;
  const chart = byId('chart');
  const width = chart.clientWidth;
  const height = 222,
    base = 191,
    top = 14;
  const color = colors[series],
    trend = data.trend;
  const graph = byId('trend');
  graph.replaceChildren();
  graph.setAttribute('viewBox', [0, 0, width, height].join(' '));
  const maximum = Math.max(1, ...trend.map((r) => r[series] ?? 0));
  const step = series === 'p95' ? 50 : 0.5;
  const ceiling = 4 * Math.ceil(maximum / (4 * step)) * step;
  const right = width - 10;
  unit = (right - startX) / trend.length;
  const gradient = svg('linearGradient', { id: 'shade', x1: 0, x2: 0, y1: 0, y2: 1 });
  gradient.append(
    svg('stop', { offset: 0, 'stop-color': color, 'stop-opacity': 0.25 }),
    svg('stop', { offset: 1, 'stop-color': color, 'stop-opacity': 0.02 }),
  );
  graph.append(gradient);
  for (let i = 0; i <= 4; i++) {
    const y = base - (i * (base - top)) / 4;
    graph.append(
      svg('line', { x1: startX, y1: y, x2: right, y2: y, stroke: '#e9e9ef', 'stroke-dasharray': '3 3' }),
      svg(
        'text',
        { x: startX - 8, y: y + 4, 'text-anchor': 'end' },
        (ceiling * i) / 4 + (series === 'p95' ? '' : '%'),
      ),
    );
  }
  const marks = width < 480 ? 3 : 6;
  for (let i = 0; i <= marks; i++) {
    const x = startX + ((right - startX) * i) / marks;
    graph.append(
      svg(
        'text',
        { x, y: height - 6, 'text-anchor': i === marks ? 'end' : 'middle' },
        date(data.start + ((data.end - data.start) * i) / marks),
      ),
    );
  }
  points = trend.map((r, index) => ({
    x: startX + (index + 0.5) * unit,
    y: r[series] === null ? null : base - ((base - top) * r[series]) / ceiling,
  }));
  // Missing measurements create gaps. Never imply a zero latency during an outage.
  let run = [];
  function flush() {
    if (!run.length) return;
    const line = run.map(({ x, y }) => x + ',' + y).join(' ');
    graph.append(
      svg('polygon', {
        points: run[0].x + ',' + base + ' ' + line + ' ' + run.at(-1).x + ',' + base,
        fill: 'url(#shade)',
      }),
      svg('polyline', {
        points: line,
        stroke: color,
        'stroke-width': 2.5,
        fill: 'none',
        'stroke-linejoin': 'round',
      }),
    );
    if (run.length === 1) graph.append(svg('circle', { cx: run[0].x, cy: run[0].y, r: 3, fill: color }));
    run = [];
  }
  for (const pt of points) {
    if (pt.y === null) flush();
    else run.push(pt);
  }
  flush();
  guide = svg('line', {
    y1: top,
    y2: base,
    stroke: color,
    'stroke-opacity': 0.45,
    'stroke-dasharray': '4 4',
  });
  marker = svg('circle', { r: 5, stroke: 'white', 'stroke-width': 2, fill: color });
  graph.append(guide, marker);
  chart.setAttribute('aria-valuemax', trend.length);
  byId('interval').textContent = data.width / 60000 + ' min buckets · ' + (series === 'p95' ? 'ms' : '%');
  inspect(position);
}
function inspect(index) {
  if (!points.length) return;
  position = Math.min(points.length - 1, Math.max(0, index));
  const point = points[position],
    row = data.trend[position];
  guide.setAttribute('x1', point.x);
  guide.setAttribute('x2', point.x);
  marker.setAttribute('visibility', point.y === null ? 'hidden' : 'visible');
  if (point.y !== null) {
    marker.setAttribute('cx', point.x);
    marker.setAttribute('cy', point.y);
  }
  const amount = format(series, row[series]);
  const text =
    date(row.at) + '–' + date(row.at + data.width) + ' UTC · ' + number(row.total) + ' attempts';
  byId('readout').replaceChildren(element('b', amount), element('span', text));
  byId('chart').setAttribute('aria-valuenow', position + 1);
  byId('chart').setAttribute('aria-valuetext', titles[series] + ', ' + amount + ', ' + text);
}
function setProvider(value) {
  provider = value;
  byId('provider').value = provider;
  load();
}
byId('provider').onchange = (event) => setProvider(event.target.value);
byId('reset').onclick = () => setProvider('all');
byId('retry').onclick = load;
for (const button of all('[data-key]'))
  button.onclick = () => {
    series = button.dataset.key;
    selectSeries();
  };
for (const button of all('[data-hours]'))
  button.onclick = () => {
    hours = Number(button.dataset.hours);
    load();
  };
for (const button of all('[data-sort]'))
  button.onclick = () => {
    const key = button.dataset.sort;
    order = key === sort ? -order : key === 'name' ? 1 : -1;
    sort = key;
    renderTable();
  };
const chart = byId('chart');
function pointAt(event) {
  const x = event.clientX - chart.getBoundingClientRect().left;
  inspect(Math.floor((x - startX) / unit));
}
chart.onpointerdown = pointAt;
chart.onpointermove = (e) => {
  if (e.pointerType === 'mouse') pointAt(e);
};
chart.onkeydown = (event) => {
  const keys = {
    ArrowLeft: position - 1,
    ArrowDown: position - 1,
    ArrowUp: position + 1,
    ArrowRight: position + 1,
    Home: 0,
    End: points.length - 1,
  };
  if (Object.hasOwn(keys, event.key)) {
    event.preventDefault();
    inspect(keys[event.key]);
  }
};
new ResizeObserver(drawTrend).observe(chart);
byId('download').onclick = () => {
  const rows = [
    [
      'start_utc',
      'end_utc',
      'scope',
      'attempts',
      'quoted',
      'declined',
      'failed',
      'p95_ms',
      'availability_pct',
      'decline_pct',
    ],
  ];
  for (const r of data.trend)
    rows.push([
      new Date(r.at).toISOString(),
      new Date(r.at + data.width).toISOString(),
      data.provider,
      r.total,
      r.quoted,
      r.declined,
      r.failed,
      r.p95,
      r.availability,
      r.declineRate,
    ]);
  const csv = rows.map((row) => row.join(',')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.download = 'signal-' + data.provider + '-' + data.hours + 'h.csv';
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
load();
