import {describe, expect, it, vi} from 'vitest'

describe('disposal symbols on Node versions without native protocols', () => {
  it('uses the shared registry fallbacks for both class methods', async () => {
    const NativeSymbol = Symbol
    const legacySymbol = Object.assign(
      (label?: string) => NativeSymbol(label),
      {for: NativeSymbol.for}
    )
    vi.stubGlobal('Symbol', legacySymbol)

    try {
      const {dispose, asyncDispose} = await import('../src/disposal-symbols')
      expect(dispose).toBe(NativeSymbol.for('Symbol.dispose'))
      expect(asyncDispose).toBe(NativeSymbol.for('Symbol.asyncDispose'))
      expect(Symbol.dispose).toBe(dispose)
      expect(Symbol.asyncDispose).toBe(asyncDispose)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
