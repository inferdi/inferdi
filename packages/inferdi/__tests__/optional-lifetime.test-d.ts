import {Container, type Lifetime} from '../src/production'

class Consumer {
  constructor(readonly value: number) {}
}

function build(lifetime: Lifetime | undefined) {
  const root = new Container().registerValue<'config', number>('config', 3)
  const graph = root
    .registerClass('class', Consumer, ['config'], lifetime)
    .registerClass('classWithLazy', Consumer, ['config'], lifetime, 'classLazy')
    .registerFactory('factory', reader => {
      // @ts-expect-error — the contextual resolver retains the graph keys
      reader.get('missing')
      return reader.get('config') + 1
    }, lifetime)
    .registerFactory('factoryWithLazy', reader => reader.get('config') * 2, lifetime, 'factoryLazy')
    .registerFactory('selected', reader => reader.get('config') - 1, ['config'], lifetime)
    .registerFactory('selectedWithLazy', reader => reader.get('config') / 2, ['config'], lifetime, 'selectedLazy')
    .registerAsyncFactory('async', value => {
      // @ts-expect-error — the dependency contextually types the positional parameter
      value.toUpperCase()
      return value + 1
    }, ['config'], lifetime)
    .registerAsyncFactory('asyncWithLazy', value => value * 2, ['config'], lifetime, 'asyncLazy')
  // @ts-expect-error — the optional lifetime can still be scoped
  graph.get('class')
  // @ts-expect-error — the lazy companion can still require a scope
  graph.get('asyncLazy')
  const scope = graph.createScope()
  const instance: Consumer = scope.get('classLazy').get()
  const sync: number = scope.get('factory') + scope.get('selectedLazy').get()
  const async: Promise<number> = scope.get('asyncLazy').get()
  return {instance, sync, async}
}

function scopedDependency(lifetime: 'scoped' | undefined, pureScoped: 'scoped' | 'transient') {
  const c = new Container().registerFactory('input', () => 3, 'scoped')
  // @ts-expect-error — undefined selects singleton, which cannot consume scoped services
  c.registerClass('class', Consumer, ['input'], lifetime)
  // @ts-expect-error — the resolver must also filter the singleton case
  c.registerFactory('factory', reader => reader.get('input'), lifetime)
  // @ts-expect-error — the positional factory must enforce the same rule
  c.registerAsyncFactory('async', (value: number) => value, ['input'], lifetime)
  c.registerClass('allowed', Consumer, ['input'], pureScoped)
}

function explicit(lifetime: 'transient' | undefined) {
  const c = new Container().registerValue<'config', number>('config', 3)
    .registerClass<'class', Consumer, [number], typeof lifetime>('class', Consumer, ['config'], lifetime)
    .registerFactory<'factory', number, typeof lifetime>('factory', reader => reader.get('config'), lifetime)
    .registerAsyncFactory<'async', readonly ['config'], (value: number) => number, typeof lifetime>(
      'async', value => value, ['config'], lifetime
    )
  const instance: Consumer = c.get('class')
  const sync: number = c.get('factory')
  const async: Promise<number> = c.getAsync('async')
  return {instance, sync, async}
}

void [build, scopedDependency, explicit]
