import type { z } from 'zod';

type Path = (string | number)[];
/** What was dropped, and the issue that started it */
type Drop = { path: Path; cause: z.ZodIssue };

/** `['spec', 'template', 'containers', 0, 'args']` → `spec.template.containers[0].args` */
const formatPath = (path: Path): string =>
  path.reduce<string>(
    (acc, part) => (typeof part === 'number' ? `${acc}[${part}]` : acc ? `${acc}.${part}` : part),
    '',
  );

const formatIssue = ({ path, message }: z.ZodIssue): string =>
  path.length > 0 ? `${formatPath(path)}: ${message}` : message;

/** `items[0] will be dropped: name: Expected string, received number` */
const formatDrop = ({ path, cause }: Drop): string =>
  `${formatPath(path)} will be dropped: ${formatIssue({
    ...cause,
    path: cause.path.slice(path.length),
  })}`;

// Paths are compared part by part: formatted, a key with a dot in it (`app.kubernetes.io/name`)
// reads as a child of a shorter key (`app`)
const isAtOrUnder = (path: Path, ancestor: Path): boolean =>
  ancestor.every((part, i) => path[i] === part);

const isSamePath = (a: Path, b: Path): boolean => a.length === b.length && isAtOrUnder(a, b);

// Stands in for a dropped array item until the end, so the indices of the items after it (and in
// later issues) still point into the input as written
const DROPPED = Symbol('dropped');

/** A deep copy of plain data, leaving out dropped array items */
const copyWithoutDropped = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.filter((item) => item !== DROPPED).map(copyWithoutDropped)
    : typeof value === 'object' && value !== null
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, copyWithoutDropped(item)]),
      )
    : value;

const getAt = (value: unknown, path: Path): unknown =>
  path.reduce<unknown>(
    (acc, key) =>
      typeof acc === 'object' && acc !== null
        ? Object.getOwnPropertyDescriptor(acc, key)?.value
        : undefined,
    value,
  );

const dropAt = (root: unknown, path: Path): void => {
  const parent = getAt(root, path.slice(0, -1));
  const key = path[path.length - 1];
  if (Array.isArray(parent) && typeof key === 'number') {
    parent[key] = DROPPED;
  } else if (typeof parent === 'object' && parent !== null) {
    Reflect.deleteProperty(parent, key);
  }
};

/** The first issue left to act on: dropped array items fail the schema too, until they're stripped */
const findNextIssue = <T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  working: unknown,
): z.ZodIssue | undefined => {
  const result = schema.safeParse(working);
  return result.success
    ? undefined
    : result.error.issues.find((issue) => getAt(working, issue.path) !== DROPPED);
};

/**
 * Parses plain data (e.g. from YAML) with the schema, dropping each property that fails it so the
 * rest can still be used. A missing required property drops its parent; when that reaches the
 * input itself, it fails. Each drop is listed as a message in `dropped`. `errors` are always the
 * issues of the input as written, for where it's used as it is instead of without the drops.
 */
export const parseDroppingInvalid = <T>(
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
  input: unknown,
):
  | { success: true; data: T; dropped: string[]; errors: string[] }
  | { success: false; errors: string[] } => {
  const first = schema.safeParse(input);
  if (first.success) {
    return { success: true, data: first.data, dropped: [], errors: [] };
  }
  const errors = first.error.issues.map(formatIssue);
  const failure = { success: false as const, errors };

  const working = copyWithoutDropped(input);
  let drops: Drop[] = [];
  for (let issue = findNextIssue(schema, working); issue; issue = findNextIssue(schema, working)) {
    const { path } = issue;
    // Nothing at the issue's path means a required property is missing: its parent goes instead
    const target = getAt(working, path) === undefined ? path.slice(0, -1) : path;
    // The input itself can't be dropped, and neither can something that isn't there (the next
    // pass would find the same issue)
    if (target.length === 0 || getAt(working, target) === undefined) {
      return failure;
    }
    // When the property is missing because it was dropped, the parent goes for the same reason
    const cause = drops.find((drop) => isSamePath(drop.path, path))?.cause ?? issue;
    // Drops inside the target are now part of it
    drops = [...drops.filter((drop) => !isAtOrUnder(drop.path, target)), { path: target, cause }];
    dropAt(working, target);
  }

  // Checks what only shows once the dropped items are gone, e.g. a list's minimum length
  const final = schema.safeParse(copyWithoutDropped(working));
  return final.success
    ? { success: true, data: final.data, dropped: drops.map(formatDrop), errors }
    : failure;
};
