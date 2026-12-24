import { mergeConfig } from 'vitest/config'
import { SeededSequencer } from './scripts/ops/seeded-sequencer.mjs'
import base from './vitest.config'

/** The ordinary suite in a seeded order. Run it through scripts/ops/test-shuffled.mjs. */
export default mergeConfig(base, {
  test: { sequence: { sequencer: SeededSequencer } },
})
