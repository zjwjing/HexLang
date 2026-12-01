export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function percentile(sorted, p) {
  const index = Math.floor(sorted.length * p / 100);
  return sorted[Math.min(index, sorted.length - 1)];
}

function measure(fn, n) {
  const started = process.hrtime.bigint();
  for (let i = 0; i < n; i += 1) fn(i);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  return Math.round(n / Math.max(elapsedMs, 0.001) * 1000);
}

export function runBench(name, fn, n, { warmup = 5_000, batches = 5 } = {}) {
  for (let i = 0; i < warmup; i += 1) fn(i);

  const batchOps = [];
  const latencies = [];
  let totalMs = 0;

  for (let batch = 0; batch < batches; batch += 1) {
    const wallStart = process.hrtime.bigint();
    for (let i = 0; i < n; i += 1) {
      const started = process.hrtime.bigint();
      fn(i);
      latencies.push(Number(process.hrtime.bigint() - started));
    }
    const batchMs = Number(process.hrtime.bigint() - wallStart) / 1e6;
    totalMs += batchMs;
    batchOps.push(Math.round(n / Math.max(batchMs, 0.001) * 1000));
  }

  latencies.sort((a, b) => a - b);
  return {
    name,
    ops: median(batchOps),
    batchOps,
    batchCount: batches,
    totalMs,
    p50: percentile(latencies, 50),
    p90: percentile(latencies, 90),
    p95: percentile(latencies, 95),
    p99: percentile(latencies, 99),
    min: latencies[0],
    max: latencies.at(-1),
    samples: n * batches,
  };
}

export function compareImplementations({ candidate, reference, n, warmup = 1_000, rounds = 5 }) {
  for (let i = 0; i < warmup; i += 1) {
    candidate(i);
    reference(i);
  }

  const candidateOps = [];
  const referenceOps = [];
  const roundSpeedups = [];
  for (let round = 0; round < rounds; round += 1) {
    const candidateFirst = round % 2 === 0;
    const first = candidateFirst ? candidate : reference;
    const second = candidateFirst ? reference : candidate;
    const firstOps = measure(first, n);
    const secondOps = measure(second, n);
    const currentOps = candidateFirst ? firstOps : secondOps;
    const baselineOps = candidateFirst ? secondOps : firstOps;
    candidateOps.push(currentOps);
    referenceOps.push(baselineOps);
    roundSpeedups.push(currentOps / baselineOps);
  }

  return {
    candidateOps: median(candidateOps),
    referenceOps: median(referenceOps),
    speedup: median(roundSpeedups),
    roundSpeedups,
  };
}

export function regressionDegradation(currentOps, baselineOps) {
  return 1 - currentOps / baselineOps;
}
