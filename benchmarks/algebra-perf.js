/**
 * 卦象演算代数性能基准（输入完全固定，无随机）
 */
import { HexagramAlgebra } from '../src/algebra/index.js';
import { runBench } from './perf-stats.js';

export const FIXED_BINARY = '101010';

export function measure(algebra = new HexagramAlgebra()) {
  const single = runBench('algebra.apply.invert', () => algebra.apply('invert', FIXED_BINARY), 2000, {
    warmup: 500,
    batches: 5,
  });
  const batch = runBench('algebra.applyAll.invert', () => algebra.applyAll('invert'), 20, {
    warmup: 5,
    batches: 5,
  });
  const verifyAll = runBench('algebra.verify.all', () => algebra.verify({ scope: { kind: 'all' } }), 3, {
    warmup: 1,
    batches: 5,
  });
  return { single, batch, verifyAll };
}

if (process.argv[1] && process.argv[1].endsWith('algebra-perf.js')) {
  const { single, batch, verifyAll } = measure();
  for (const result of [single, batch, verifyAll]) {
    console.log(
      `${result.name}: p50=${(result.p50 / 1e6).toFixed(3)}ms ` +
        `p95=${(result.p95 / 1e6).toFixed(3)}ms p99=${(result.p99 / 1e6).toFixed(3)}ms`,
    );
  }
}