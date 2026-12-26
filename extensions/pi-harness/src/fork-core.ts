export interface ForkPointLike {
  index: number;
  entryId: string;
  role: string;
  preview: string;
}

/** Resolve a `/fork-at` or `/rewind` argument to a single point. */
export function resolvePointArg<T extends ForkPointLike>(
  points: T[],
  arg: string,
): { point?: T; error?: string } {
  const numeric = Number(arg);
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= points.length) {
    return { point: points[numeric - 1] };
  }
  const exact = points.find((p) => p.entryId === arg);
  if (exact) return { point: exact };
  const matches = points.filter((p) => p.entryId.startsWith(arg));
  if (matches.length === 1) return { point: matches[0] };
  if (matches.length > 1) {
    return { error: `Ambiguous fork point "${arg}" matches ${matches.length} entries.` };
  }
  return { error: `No fork point matches "${arg}".` };
}
