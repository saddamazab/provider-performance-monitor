export const minute = 60_000;
export const end = Date.UTC(2026, 8, 16, 18);
export const providers = ['Cedar', 'Maple', 'Birch', 'Aspen', 'Willow'];

// A reproducible replay lets two reviewers investigate the same anomaly.
function generator(seed) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

export function makeReplay(seed = 137) {
  const random = generator(seed);
  const attempts = [];
  for (let minutesAgo = 48 * 60; minutesAgo > 0; minutesAgo -= 5) {
    const bucket = end - minutesAgo * minute;
    const hour = new Date(bucket).getUTCHours();
    for (const [index, provider] of providers.entries()) {
      const slow = provider === 'Cedar' && minutesAgo <= 150 && minutesAgo > 105;
      const policy = provider === 'Maple' && minutesAgo <= 70 && minutesAgo > 35;
      const daytime = hour >= 7 && hour < 19;
      const count = (daytime ? 29 : 8) + Math.floor(random() * 19) + index * 2;
      for (let i = 0; i < count; i++) {
        const at = bucket + Math.floor(random() * 5 * minute);
        const base = 155 + index * 38 + 48 * Math.cos(minutesAgo / 17);
        const technical = random() < (slow ? 0.29 : 0.009 + index * 0.001);
        const rejected = random() < (policy ? 0.61 : 0.031 + 0.003 * index);
        const reason = random();
        let outcome = 'quoted';
        if (technical) outcome = reason < 0.55 ? 'timeout' : reason < 0.88 ? 'upstream' : 'invalid';
        else if (rejected) outcome = policy || reason < 0.69 ? 'eligibility' : 'coverage';
        const duration =
          outcome === 'timeout'
            ? 3000
            : Math.round(base + random() ** 3 * 410 + (slow ? 1130 + random() * 730 : 0));
        attempts.push({ at, provider, outcome, duration });
      }
    }
  }
  return attempts.sort((a, b) => a.at - b.at);
}
