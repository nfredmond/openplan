import { createHash } from "node:crypto";
import path from "node:path";

/**
 * The file order for the shuffled run. The seed decides both the order and,
 * when the suite runs in parts, which files share a part. Vitest's own split
 * uses the file path alone, so two files kept apart by it would never meet in
 * any shuffled run, and one could leak into the other unseen.
 *
 * Every part must be given the same seed. Together the parts then hold every
 * file exactly once.
 */

/** Files in seeded order. `keyOf` must return a path that is the same on every machine. */
export function seededOrder(files, seed, keyOf) {
  return files
    .map((file) => {
      const key = keyOf(file);
      return { file, key, rank: createHash("sha256").update(`${seed}\0${key}`).digest("hex") };
    })
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ file }) => file);
}

/** Part `index` of `count`, counting from 1. Sizes differ by at most one. */
export function seededPart(files, seed, keyOf, { index, count }) {
  return seededOrder(files, seed, keyOf).filter((_, position) => position % count === index - 1);
}

/** The class vitest.shuffled.config.ts hands to Vitest. */
export class SeededSequencer {
  constructor(ctx) {
    this.ctx = ctx;
  }

  keyOf = (spec) => path.relative(this.ctx.config.root, spec.moduleId).split(path.sep).join("/");

  async shard(files) {
    return seededPart(files, this.ctx.config.sequence.seed, this.keyOf, this.ctx.config.shard);
  }

  async sort(files) {
    return seededOrder(files, this.ctx.config.sequence.seed, this.keyOf);
  }
}
