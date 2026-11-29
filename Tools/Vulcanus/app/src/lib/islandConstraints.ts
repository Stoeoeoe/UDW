import { tileIndex } from './islandGeography';
import type {
  Constraint,
  ConstraintTarget,
  IslandDiagnostic,
  IslandInstance,
  Preference,
  Tile,
} from './islandPlanningModel';

export const distance = (a: Tile, b: Tile) => Math.hypot(a.x - b.x, a.y - b.y);

export function matchesConstraintTarget(instance: IslandInstance, selector: ConstraintTarget) {
  return 'request' in selector
    ? instance.request === selector.request
    : instance.tags.includes(selector.tag);
}

interface MeasuredRange {
  min: number;
  max: number;
}

function outside(measured: MeasuredRange, bounds: MeasuredRange) {
  return Math.max(0, bounds.min - measured.min, measured.max - bounds.max);
}

export function numericCheck(
  check: Pick<IslandDiagnostic, 'id' | 'request' | 'target' | 'message'>,
  measured: number | MeasuredRange,
  { allowed, desired, weight = 1 }: Preference,
  passingEndpoint: 'min' | 'max' = 'max',
): IslandDiagnostic {
  const range = typeof measured === 'number' ? { min: measured, max: measured } : measured;
  const violation = outside(range, allowed);
  const deviation = desired ? outside(range, desired) : 0;
  const bounds = violation ? allowed : (desired ?? allowed);
  const below = Math.max(0, bounds.min - range.min);
  const above = Math.max(0, range.max - bounds.max);
  const actual = below > above ? range.min : above ? range.max : range[passingEndpoint];
  return {
    ...check,
    allowed,
    desired,
    actual,
    outcome: violation ? 'violated' : deviation ? 'relaxed' : 'satisfied',
    penalty: (deviation * weight) / Math.max(1, allowed.max - allowed.min),
  };
}

export function condition(
  request: string,
  id: string,
  passes: boolean,
  message: string,
): IslandDiagnostic {
  return { request, id, outcome: passes ? 'satisfied' : 'violated', message, penalty: 0 };
}

interface EvaluationInput {
  subjects: IslandInstance[];
  targets: IslandInstance[];
  eligibleArea: number;
  width: number;
  reachableFrom: (anchor: Tile) => ReadonlySet<number>;
}

type Evaluation = number | boolean | { deferred: string } | MeasuredRange | undefined;
type Evaluators = Record<Constraint['kind'], (input: EvaluationInput) => Evaluation>;

function measureDistances(
  { subjects, targets }: EvaluationInput,
  aggregation: 'nearestPerSubject' | 'allPairs',
): MeasuredRange | undefined {
  let min = Infinity;
  let max = -Infinity;
  for (const subject of subjects) {
    let nearest = Infinity;
    for (const target of targets) {
      if (target.id === subject.id) continue;
      const tiles = distance(subject.anchor, target.anchor);
      if (aggregation === 'nearestPerSubject') nearest = Math.min(nearest, tiles);
      else {
        min = Math.min(min, tiles);
        max = Math.max(max, tiles);
      }
    }
    if (aggregation === 'nearestPerSubject') {
      if (!Number.isFinite(nearest)) return;
      min = Math.min(min, nearest);
      max = Math.max(max, nearest);
    }
  }
  if (Number.isFinite(max)) return { min, max };
}

export const islandConstraintEvaluators: Evaluators = {
  density: ({ subjects, eligibleArea }) => (eligibleArea ? subjects.length / eligibleArea : 0),
  distance: (input) => measureDistances(input, 'nearestPerSubject'),
  separation: (input) => measureDistances(input, 'allPairs'),
  avoid: ({ subjects, targets, width }) =>
    subjects.every((subject) => {
      const extent = subject.footprint.length ? subject.footprint : [subject.anchor];
      const blocked = new Set(
        targets
          .filter((target) => target.id !== subject.id)
          .flatMap((target) => [...target.footprint, ...target.corridor, ...target.clearance])
          .map((point) => tileIndex(point, width)),
      );
      return extent.every((point) => !blocked.has(tileIndex(point, width)));
    }),
  reachable: ({ subjects, targets, width, reachableFrom }) =>
    subjects.every((subject) =>
      targets.some(
        (target) =>
          target.id !== subject.id &&
          reachableFrom(target.anchor).has(tileIndex(subject.anchor, width)),
      ),
    ),
  visibility: () => ({ deferred: 'Visibility requires a downstream camera check.' }),
};

export function evaluateIslandConstraint(
  request: string,
  constraint: Constraint,
  input: Omit<EvaluationInput, 'subjects' | 'targets'> & { instances: IslandInstance[] },
  evaluators = islandConstraintEvaluators,
): IslandDiagnostic {
  const subjects = input.instances.filter((instance) => instance.request === request);
  const selector = 'target' in constraint ? constraint.target : undefined;
  const target = selector && ('request' in selector ? selector.request : `tag ${selector.tag}`);
  const targets = selector
    ? input.instances.filter((instance) => matchesConstraintTarget(instance, selector))
    : [];
  const message = `${constraint.kind}${target ? ` · ${target}` : ''}`;
  const check = (passes: boolean, detail: string) => ({
    ...condition(request, constraint.id, passes, detail),
    target,
  });
  if (subjects.length === 0 && constraint.kind !== 'density') {
    return check(true, `${message} · No subject placed`);
  }
  const actual = evaluators[constraint.kind]({ ...input, subjects, targets });
  if (typeof actual === 'object' && 'deferred' in actual) {
    return {
      request,
      id: constraint.id,
      outcome: 'deferred',
      penalty: 0,
      message: actual.deferred,
    };
  }
  if (typeof actual === 'boolean') return check(actual, message);
  if (actual === undefined || (typeof actual === 'number' && !Number.isFinite(actual))) {
    const noPairs = constraint.kind === 'separation' && targets.length > 0;
    return check(noPairs, `${message} · No matching pair`);
  }
  if (!('bounds' in constraint))
    throw new Error(`${constraint.kind} requires a boolean evaluator.`);
  return numericCheck(
    { request, id: constraint.id, target, message },
    actual,
    constraint.bounds,
    constraint.kind === 'separation' ? 'min' : 'max',
  );
}
