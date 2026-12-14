import {Container} from '../src/production'
import {Container as Development} from '../src/development'

type Reader = {has(key: string): boolean}

function build(reader: Reader): string
function build(): number
function build(reader?: Reader): string | number {
  return reader === undefined ? 1 : 'ready'
}

function reverse(): number
function reverse(reader: Reader): string
function reverse(reader?: Reader): string | number {
  return reader === undefined ? 1 : 'ready'
}

function other(reader: Reader): string
function other(id: number): number
function other(input: Reader | number): string | number {
  return typeof input === 'number' ? input : 'ready'
}

const graph = new Container()
  .registerFactory('default', build)
  .registerFactory('lifetime', build, 'scoped')
  .registerFactory('lazy', build, 'transient', 'defer')
  .registerFactory('selected', build, [])
  .registerFactory('scoped', build, [], 'scoped')
  .registerFactory('selectedLazy', build, [], undefined, 'selectedDefer')
  .createScope()

const values: string[] = [
  graph.get('default'), graph.get('lifetime'), graph.get('lazy'), graph.get('defer').get(),
  graph.get('selected'), graph.get('scoped'), graph.get('selectedLazy'), graph.get('selectedDefer').get()
]
// @ts-expect-error — a reader is always passed
graph.get('default').toFixed()
// @ts-expect-error — the companion uses the same invocation
graph.get('selectedDefer').get().toFixed()

declare function optional(reader?: Reader): string
declare function optional(): number
declare function rest(...readers: Reader[]): string
declare function rest(): number
declare function ignored(): number
declare function ignored(id: number): string
declare function either(reader: Reader): number
declare function either(reader: object): string

const more = new Development()
  .registerFactory('reverse', reverse)
  .registerFactory('other', other)
  .registerFactory('optional', optional)
  .registerFactory('rest', rest, [])
  .registerFactory('either', either)

const strings: string[] = [more.get('reverse'), more.get('other'), more.get('optional'), more.get('rest')]
// A single zero-argument function may ignore a reader. An overload that
// accepts only a number does not describe the actual one-argument call.
declare function reversed(id: number): string
declare function reversed(): number
declare const mixed: typeof ignored | (() => boolean)
const empty = new Container()
// @ts-expect-error — no overload accepts the reader
empty.registerFactory('bad', ignored)
// @ts-expect-error — overload order cannot authorize the call
empty.registerFactory('bad', reversed, 'scoped')
// @ts-expect-error — the lazy companion uses the same invocation
empty.registerFactory('bad', ignored, undefined, 'later')
// @ts-expect-error — a selected reader is still passed
empty.registerFactory('bad', reversed, [])
// @ts-expect-error — selected transient factory receives a reader
empty.registerFactory('bad', ignored, [], 'transient')
// @ts-expect-error — selected lazy registration also requires a match
empty.registerFactory('bad', reversed, [], 'scoped', 'later')
// @ts-expect-error — every branch must accept the call
empty.registerFactory('bad', mixed)
const ignoredResult: number = empty.registerFactory('zero', () => 1, []).get('zero')
const bothResults: number | string = more.get('either')
// @ts-expect-error — both applicable signatures contribute to the result
const ambiguous: string = more.get('either')
declare const choice: typeof build | ((reader: Reader) => boolean)
const alternative: string | boolean = new Container().registerFactory('choice', choice).get('choice')
// @ts-expect-error — a replacement must have the reader overload's result type
more.override('reverse', 2)

const generic = new Container().registerValue('seed', 1)
  .registerFactory('identity', <T>(reader: T) => reader)
  .registerFactory('wrap', <T extends Reader>(reader: T) => ({reader}), ['seed'])
  .registerFactory('zero', () => 1)
  .registerFactory('context', reader => reader.get('seed') + 1)
  .registerFactory('selected', reader => reader.get('context'), ['context'])
  .registerFactory<'explicit', number>('explicit', reader => reader.get('seed'))
  .registerFactory<'explicitSelected', number, readonly ['seed']>('explicitSelected', r => r.get('seed'), ['seed'])
const seed: 1 = generic.get('identity').get('seed')
const wrapped: 1 = generic.get('wrap').reader.get('seed')
// @ts-expect-error — selected reader keeps its key restrictions
generic.get('wrap').reader.get('context')
// @ts-expect-error — explicit generics still check the callback
generic.registerFactory<'wrong', string>('wrong', () => 1)

void [values, strings, ignoredResult, bothResults, ambiguous, alternative, seed, wrapped]

// A final generic signature may hide earlier overloads from the bounded
// signature walk. Do not specialize it as if it were the only signature.
declare function overloadedGeneric(reader: Reader): string
declare function overloadedGeneric<T>(reader: T): T
const uncertain = empty.registerFactory('generic', overloadedGeneric).get('generic')
// @ts-expect-error — the first signature can return a string
uncertain.has('key')
