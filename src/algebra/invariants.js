/**
 * 七类不变量验证与报告组装（只读、确定性、可复现）
 *
 * - closure / involution / commutativity / group / mutual-convergence /
 *   change-cancellation / data-consistency
 * - group 在「置换函数层」验证，避免自综卦（乾/坤等）单点判定退化误报
 * - 任一卦/算子执行异常都记为失败反例，不静默跳过
 */
import relationsData from '../../data/knowledge/canonical/relations.json' with { type: 'json' };
import { fail } from './errors.js';
import { resolveRef } from './identity.js';
import { applyOperator } from './operators.js';
import { INVARIANT_NAMES, REPORT_SCHEMA, validateReport } from './report-validate.js';

export const CHANGE_REPRESENTATIVES = Object.freeze([
  Object.freeze([1]),
  Object.freeze([2]),
  Object.freeze([3]),
  Object.freeze([4]),
  Object.freeze([5]),
  Object.freeze([6]),
  Object.freeze([1, 2]),
  Object.freeze([3, 4]),
  Object.freeze([5, 6]),
  Object.freeze([1, 6]),
  Object.freeze([2, 4]),
  Object.freeze([1, 3, 5]),
  Object.freeze([1, 2, 3, 4, 5, 6]),
]);

function counterexample(invariant, operator, hexagram, path, expected, actual) {
  return Object.freeze({
    invariant,
    operator: operator ?? null,
    hexagram,
    path: Object.freeze([...path]),
    expected: String(expected),
    actual: String(actual),
  });
}

function summarize(name, checked, counterexamples) {
  const failed = counterexamples.length;
  return Object.freeze({
    name,
    passed: failed === 0,
    passRate: checked === 0 ? 100 : Number((((checked - failed) / checked) * 100).toFixed(4)),
    checked,
    failed,
    counterexamples: Object.freeze(counterexamples),
  });
}

function describeError(error) {
  if (error && typeof error === 'object' && typeof error.code === 'string') return error.code;
  return 'ERROR';
}

function deepFreeze(value) {
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    return Object.freeze(value);
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    return Object.freeze(value);
  }
  return value;
}

function scopeLabel(scope) {
  if (scope.kind === 'all') return 'all';
  if (scope.kind === 'single') return 'single';
  return 'set';
}

function scopeRefs(index, scope) {
  if (!scope || typeof scope !== 'object' || !scope.kind) fail('EMPTY_SCOPE');
  if (scope.kind === 'all') return index.ordered;
  if (scope.kind === 'single') {
    if (scope.input === undefined || scope.input === null) fail('EMPTY_SCOPE');
    return [resolveRef(index, scope.input)];
  }
  if (scope.kind === 'set') {
    if (!Array.isArray(scope.inputs) || scope.inputs.length === 0) fail('EMPTY_SCOPE');
    return scope.inputs.map(input => resolveRef(index, input));
  }
  fail('EMPTY_SCOPE');
}

export function createInvariants({ registry, index, relations = relationsData.relations, algebraVersion = '1.0.0' }) {
  const applyNow = (operator, binary, positions) => applyOperator(registry, operator, binary, positions).resultBin;

  function runClosure(refs) {
    const counterexamples = [];
    let checked = 0;
    for (const name of registry.names()) {
      const spec = registry.describe(name);
      const positionSets = spec.requiresPositions ? [[1], [2], [3], [4], [5], [6]] : [null];
      for (const ref of refs) {
        for (const positions of positionSets) {
          checked += 1;
          try {
            const applied = applyOperator(registry, name, ref.binary, positions ?? undefined);
            const target = index.byBinary.get(applied.resultBin);
            if (!target || index.byBinaryIndex.get(applied.resultBin) === undefined || target.binary !== applied.resultBin) {
              counterexamples.push(counterexample('closure', name, ref.binary, [name], ref.binary, applied.resultBin));
            }
          } catch (error) {
            counterexamples.push(counterexample('closure', name, ref.binary, [name], ref.binary, describeError(error)));
          }
        }
      }
    }
    return summarize('closure', checked, counterexamples);
  }

  function runInvolution(refs) {
    const counterexamples = [];
    let checked = 0;
    for (const name of registry.names()) {
      const spec = registry.describe(name);
      if (!spec.isInvolution) continue;
      const positionSets = spec.requiresPositions ? [[1], [2], [3], [4], [5], [6]] : [null];
      for (const ref of refs) {
        for (const positions of positionSets) {
          checked += 1;
          try {
            const once = applyNow(name, ref.binary, positions ?? undefined);
            const twice = applyNow(name, once, positions ?? undefined);
            if (twice !== ref.binary) {
              counterexamples.push(counterexample('involution', name, ref.binary, [name, name], ref.binary, twice));
            }
          } catch (error) {
            counterexamples.push(counterexample('involution', name, ref.binary, [name, name], ref.binary, describeError(error)));
          }
        }
      }
    }
    return summarize('involution', checked, counterexamples);
  }

  function runCommutativity(refs) {
    const counterexamples = [];
    let checked = 0;
    for (const ref of refs) {
      checked += 1;
      try {
        const left = applyNow('invert', applyNow('reverse', ref.binary));
        const right = applyNow('reverse', applyNow('invert', ref.binary));
        if (left !== right) {
          counterexamples.push(counterexample('commutativity', null, ref.binary, ['invert', 'reverse'], left, right));
        }
      } catch (error) {
        counterexamples.push(counterexample('commutativity', null, ref.binary, ['invert', 'reverse'], ref.binary, describeError(error)));
      }
    }
    return summarize('commutativity', checked, counterexamples);
  }

  function runGroup(refs) {
    const counterexamples = [];
    let checked = 0;
    const universe = index.ordered.map(ref => ref.binary);

    const elements = {
      identity: binary => binary,
      invert: binary => applyNow('invert', binary),
      reverse: binary => applyNow('reverse', binary),
      invertReverse: binary => applyNow('invert', applyNow('reverse', binary)),
    };
    const names = Object.keys(elements);

    for (const name of names.slice(1)) {
      let witness = 0;
      for (const binary of universe) {
        checked += 1;
        try {
          if (elements[name](binary) !== binary) witness += 1;
        } catch (error) {
          counterexamples.push(counterexample('group', name, binary, [name], binary, describeError(error)));
        }
      }
      if (witness === 0) {
        counterexamples.push(counterexample('group', name, universe[0], [name], 'non-identity', 'identity'));
      }
    }

    for (const name of names) {
      const seen = new Set();
      for (const binary of universe) {
        checked += 1;
        try {
          const output = elements[name](binary);
          if (seen.has(output)) {
            counterexamples.push(counterexample('group', name, binary, [name], 'permutation', output));
          }
          seen.add(output);
        } catch (error) {
          counterexamples.push(counterexample('group', name, binary, [name], 'permutation', describeError(error)));
        }
      }
      if (seen.size !== universe.length) {
        counterexamples.push(counterexample('group', name, universe[0], [name], `${universe.length}`, `${seen.size}`));
      }
    }

    for (const left of names) {
      for (const right of names) {
        for (const binary of universe) {
          checked += 1;
          try {
            const composed = elements[left](elements[right](binary));
            const match = names.find(name => elements[name](binary) === composed);
            if (!match) {
              counterexamples.push(counterexample('group', `${left}∘${right}`, binary, [right, left], 'group member', composed));
            }
          } catch (error) {
            counterexamples.push(counterexample('group', `${left}∘${right}`, binary, [right, left], 'group member', describeError(error)));
          }
        }
      }
    }
    return summarize('group', checked, counterexamples);
  }

  function runMutualConvergence(refs) {
    const counterexamples = [];
    let checked = 0;
    for (const ref of refs) {
      checked += 1;
      try {
        const seen = new Map([[ref.binary, 0]]);
        const orbit = [ref.binary];
        let current = ref.binary;
        let converged = false;
        for (let step = 1; step <= 64; step += 1) {
          current = applyNow('mutual', current);
          if (seen.has(current)) {
            const first = seen.get(current);
            const period = current === orbit.at(-1) ? 1 : step - first;
            if (!Number.isInteger(period) || period < 1) {
              counterexamples.push(counterexample('mutual-convergence', 'mutual', ref.binary, orbit, 'period>=1', period));
            }
            converged = true;
            break;
          }
          seen.set(current, step);
          orbit.push(current);
        }
        if (!converged) {
          counterexamples.push(counterexample('mutual-convergence', 'mutual', ref.binary, orbit, 'converged<=64', 'no-repeat'));
        }
      } catch (error) {
        counterexamples.push(counterexample('mutual-convergence', 'mutual', ref.binary, ['mutual'], 'converged', describeError(error)));
      }
    }
    return summarize('mutual-convergence', checked, counterexamples);
  }

  function runChangeCancellation(refs) {
    const counterexamples = [];
    let checked = 0;
    for (const ref of refs) {
      for (const positions of CHANGE_REPRESENTATIVES) {
        checked += 1;
        try {
          const once = applyNow('change', ref.binary, positions);
          const twice = applyNow('change', once, positions);
          if (twice !== ref.binary) {
            counterexamples.push(counterexample('change-cancellation', 'change', ref.binary, ['change', `positions=${positions.join(',')}`, 'change'], ref.binary, twice));
          }
        } catch (error) {
          counterexamples.push(counterexample('change-cancellation', 'change', ref.binary, ['change'], ref.binary, describeError(error)));
        }
      }
    }
    return summarize('change-cancellation', checked, counterexamples);
  }

  function runDataConsistency(refs) {
    const counterexamples = [];
    let checked = 0;
    const byId = new Map(relations.map(relation => [relation.hexagram_id, relation]));
    const relationKeys = ['cuo', 'zong', 'hu', 'jiao'];

    for (const ref of refs) {
      const relation = byId.get(ref.record.id);
      checked += 1;
      if (!relation) {
        counterexamples.push(counterexample('data-consistency', null, ref.binary, [], 'relation-record', 'missing'));
        continue;
      }
      if (relation.base_binary !== ref.binary) {
        counterexamples.push(counterexample('data-consistency', null, ref.binary, [], relation.base_binary, ref.binary));
      }
      for (const key of relationKeys) {
        checked += 1;
        try {
          const computed = applyNow(key, ref.binary);
          const expected = relation[key]?.binary;
          if (computed !== expected) {
            counterexamples.push(counterexample('data-consistency', key, ref.binary, [key], expected, computed));
          }
        } catch (error) {
          counterexamples.push(counterexample('data-consistency', key, ref.binary, [key], 'computed', describeError(error)));
        }
      }
      for (const change of relation.single_line_changes ?? []) {
        checked += 1;
        try {
          const computed = applyNow('change', ref.binary, [change.position]);
          if (computed !== change.binary) {
            counterexamples.push(counterexample('data-consistency', 'change', ref.binary, ['change', `positions=${change.position}`], change.binary, computed));
          }
        } catch (error) {
          counterexamples.push(counterexample('data-consistency', 'change', ref.binary, ['change'], change.binary, describeError(error)));
        }
      }
      for (const key of ['cuo', 'zong', 'jiao']) {
        checked += 1;
        try {
          if (applyNow(key, applyNow(key, ref.binary)) !== ref.binary) {
            counterexamples.push(counterexample('data-consistency', key, ref.binary, [key, key], ref.binary, applyNow(key, applyNow(key, ref.binary))));
          }
        } catch (error) {
          counterexamples.push(counterexample('data-consistency', key, ref.binary, [key, key], ref.binary, describeError(error)));
        }
      }
    }
    return summarize('data-consistency', checked, counterexamples);
  }

  const runners = {
    closure: runClosure,
    involution: runInvolution,
    commutativity: runCommutativity,
    group: runGroup,
    'mutual-convergence': runMutualConvergence,
    'change-cancellation': runChangeCancellation,
    'data-consistency': runDataConsistency,
  };

  function verify(request) {
    if (!request || typeof request !== 'object') fail('EMPTY_SCOPE');
    const refs = scopeRefs(index, request.scope);
    const requested = request.invariants === undefined ? [...INVARIANT_NAMES] : request.invariants;
    if (!Array.isArray(requested) || requested.length === 0) fail('EMPTY_SCOPE');
    for (const name of requested) {
      if (!INVARIANT_NAMES.includes(name)) fail('UNKNOWN_INVARIANT');
    }

    const results = requested.map(name => {
      try {
        return runners[name](refs);
      } catch (error) {
        return summarize(name, 1, [counterexample(name, null, refs[0]?.binary ?? '', [], 'ok', describeError(error))]);
      }
    });
    const pass = results.filter(result => result.passed).length;
    const report = deepFreeze({
      schema: REPORT_SCHEMA,
      scope: scopeLabel(request.scope),
      datasetSha256: index.datasetSha256,
      results,
      summary: { total: results.length, pass, fail: results.length - pass },
      counterexamples: results.flatMap(result => [...result.counterexamples]),
    });

    const errors = validateReport(report);
    if (errors.length) fail('DATA_INCONSISTENT', errors.join('; '));
    return report;
  }

  function fingerprint() {
    return Object.freeze({
      datasetSha256: index.datasetSha256,
      tableVersion: registry.tableVersion,
      algebraVersion,
    });
  }

  return { verify, fingerprint };
}