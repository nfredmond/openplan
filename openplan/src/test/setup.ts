import '@testing-library/jest-dom'
import { configure, getConfig } from '@testing-library/react'
import { installJsdomDialogShim } from './guided-flow-jsdom-dialog-shim'

// jsdom has no `<dialog>` methods at all. See the shim's header for what it
// models and — more importantly — what no test using it may claim.
installJsdomDialogShim()

// jsdom has a single event loop and no Web Locks. Run synchronous storage
// sections inline here. Real cross-tab scheduling needs a browser check.
if (typeof window !== 'undefined' && !window.navigator.locks) {
  Object.defineProperty(window.navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, work: () => unknown) => work() },
  })
}

// Testing Library's findBy and waitFor give up after one second by default.
// Five seconds only lengthens a wait that was going to fail; a passing test
// returns as soon as its element appears. It did not fix the
// invoice-record-composer-award-terms failures of October 24 and November 2,
// which were a stale submit handler in GuidedFlow, not a slow runner.
//
// React shows new text first and runs the effects that follow it, such as
// moving focus, a moment later. On a busy machine findBy and waitFor could
// return in between, so a test that read the focus next failed now and then.
// One more turn of the event loop lets those effects run first.
const { asyncWrapper } = getConfig()
const nextTurn = setImmediate
configure({
  asyncUtilTimeout: 5_000,
  asyncWrapper: (wait) =>
    asyncWrapper(async () => {
      const found = await wait()
      await new Promise<void>((done) => nextTurn(done))
      return found
    }),
})
