// Thin compatibility adapter so existing `node:test` suites can run under
// Vitest without rewriting all 692 test files in a single migration PR.
import {
  test as vitestTest,
  beforeAll,
  afterAll,
  onTestFinished,
  vi
} from 'vitest'

function createMockHelper(afterCbs) {
  const spies = []
  return {
    method(target, name, impl) {
      const spy = vi.spyOn(target, name)
      if (typeof impl === 'function') spy.mockImplementation(impl)
      spies.push(spy)
      const wrapped = function (...args) {
        return spy(...args)
      }
      wrapped.mock = {
        callCount: () => spy.mock.calls.length,
        get calls() {
          return spy.mock.calls.map((args, i) => ({
            arguments: args,
            result: spy.mock.results[i]?.value
          }))
        },
        mockImplementation: fn => {
          spy.mockImplementation(fn)
          return wrapped
        },
        resetCalls: () => spy.mockClear(),
        restore: () => spy.mockRestore()
      }
      return wrapped
    },
    timers: {
      enable(opts = {}) {
        vi.useFakeTimers({
          toFake: opts.apis?.includes('Date') ? ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] : ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
          now: opts.now
        })
        afterCbs.push(() => vi.useRealTimers())
      },
      tick(ms) {
        vi.advanceTimersByTime(ms)
      },
      setTime(ms) {
        vi.setSystemTime(ms)
      },
      reset() {
        vi.useRealTimers()
      }
    },
    restore() {
      for (const spy of spies.splice(0).reverse()) spy.mockRestore()
    }
  }
}

function makeContext(vitestCtx, afterCbs) {
  const mock = createMockHelper(afterCbs)
  return {
    signal: vitestCtx.signal,
    name: vitestCtx.task.name,
    after(fn) {
      afterCbs.push(fn)
    },
    skip(message) {
      vitestCtx.skip(message)
    },
    diagnostic(message) {
      console.log(`# ${message}`)
    },
    mock,
    async test(name, optsOrFn, maybeFn) {
      const fn = typeof optsOrFn === 'function' ? optsOrFn : maybeFn
      const opts = typeof optsOrFn === 'object' && optsOrFn !== null ? optsOrFn : {}
      if (opts.skip) return
      const subAfter = []
      const subCtx = makeContext(vitestCtx, subAfter)
      try {
        await fn(subCtx)
      } finally {
        subCtx.mock.restore()
        for (const cb of subAfter.reverse()) await cb()
      }
    }
  }
}

function wrapRunner(name, optsOrFn, maybeFn, baseFn = vitestTest) {
  const opts = typeof optsOrFn === 'object' && optsOrFn !== null ? optsOrFn : {}
  const fn = typeof optsOrFn === 'function' ? optsOrFn : maybeFn
  if (opts.skip) {
    baseFn.skip(name, () => {})
    return
  }
  const run = async vitestCtx => {
    const afterCbs = []
    const ctx = makeContext(vitestCtx, afterCbs)
    onTestFinished(async () => {
      ctx.mock.restore()
      for (const cb of afterCbs.reverse()) await cb()
    })
    return await fn(ctx)
  }
  if (opts.timeout) baseFn(name, { timeout: opts.timeout }, run)
  else baseFn(name, run)
}

export function test(name, optsOrFn, maybeFn) {
  return wrapRunner(name, optsOrFn, maybeFn, vitestTest)
}
test.skip = (name, optsOrFn, maybeFn) => wrapRunner(name, optsOrFn, maybeFn, vitestTest.skip)
test.only = (name, optsOrFn, maybeFn) => wrapRunner(name, optsOrFn, maybeFn, vitestTest.only)

export function before(fn) {
  return beforeAll(fn)
}

export function after(fn) {
  return afterAll(fn)
}

export default test
