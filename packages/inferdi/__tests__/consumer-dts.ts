import {
  Container,
  type AsyncLazy,
  type AsyncLazySpec,
  type AsyncSpec,
  type DependenciesMap,
  type Lazy,
  type Lifetime,
  type Module,
  type ModuleContainer,
  type LazySpec,
  type ScopeInputMap,
  type Spec,
  type WithRequirements
} from '@inferdi/inferdi'
import {Container as Testing} from '@inferdi/inferdi/testing'
// @ts-expect-error — the companion mode discriminant stays package-internal
import type {lazyMode} from '@inferdi/inferdi'

using container = new Container().registerValue('answer', 42)

const answer: number = container.get('answer')

// @ts-expect-error — construction cannot assert pre-existing registrations
new Container<{database: Spec<number>}>()
// @ts-expect-error — explicitly selecting full access does not make a graph real
new Container<{database: Spec<number>}, true>({fast: true})
// @ts-expect-error — construction cannot create the restricted module capability
new Container<{}, false>()
new Container<{}, true>()

class OptionalArgument {
  constructor(readonly value = 5) {}
}

class UnknownArguments {
  constructor(readonly first: unknown, readonly second?: unknown, ..._rest: unknown[]) {}
}

const unknownGraph = container.registerClass('unknown', UnknownArguments, ['answer', 'answer', 'answer'])
const unknownArguments: UnknownArguments = unknownGraph.get('unknown')
container.registerClass<'explicitUnknown', UnknownArguments, readonly [unknown]>('explicitUnknown', UnknownArguments, ['answer'])
// @ts-expect-error — assignability to unknown does not make an unregistered key valid
container.registerClass('invalidUnknown', UnknownArguments, ['missing'])
void unknownArguments

function optionalDependencyKeys(maybe: readonly [key?: 'answer'], choices: readonly [] | readonly ['answer']) {
  // This consumer compiles without exactOptionalPropertyTypes
  // @ts-expect-error — an optional position can contain a present undefined
  container.registerClass('maybe', OptionalArgument, maybe)
  // @ts-expect-error — the same applies to async factory injection
  container.registerAsyncFactory('maybe', (value: number = 5) => value, maybe)
  container.registerClass('union', OptionalArgument, choices)
  container.registerAsyncFactory('asyncUnion', (value: number = 5) => value, choices)

  // @ts-expect-error — undefined is not a positional key
  container.registerClass('service', OptionalArgument, [undefined])
  // @ts-expect-error — undefined is not a positional key
  container.registerClass('service', OptionalArgument, [undefined], 'scoped')
  // @ts-expect-error — undefined is not a positional key
  container.registerClass('service', OptionalArgument, [undefined], undefined, 'lazy')
  // @ts-expect-error — undefined is not a positional key
  container.registerClass('service', OptionalArgument, [undefined], 'scoped', 'lazy')
  // @ts-expect-error — undefined is not a positional key
  container.registerAsyncFactory('service', (value: number = 5) => value, [undefined])
  // @ts-expect-error — undefined is not a positional key
  container.registerAsyncFactory('service', (value: number = 5) => value, [undefined], 'scoped')
  // @ts-expect-error — undefined is not a positional key
  container.registerAsyncFactory('service', (value: number = 5) => value, [undefined], undefined, 'lazy')
  // @ts-expect-error — undefined is not a positional key
  container.registerAsyncFactory('service', (value: number = 5) => value, [undefined], 'scoped', 'lazy')
}

await using scope = container.createScope()

const scopedAnswer: number = scope.get('answer')

void answer
void scopedAnswer

function buildSelected(key: 'a' | 'b', other: 'a' | 'b') {
  const named: Module<{}, {fixed: Spec<42>}, typeof key> = (c) =>
    c.registerValue('fixed', 42).registerValue(key, true)
  const selected = new Container().use(named).createScope()
    .registerValue('c', 'fresh')
  const fixed: 42 = selected.get('fixed')
  const fresh: 'fresh' = selected.get('c')
  const definite: Container.SyncReadyKeys<typeof selected> = 'fixed'
  // @ts-expect-error — the graph guarantees neither possible registration
  selected.get('b')
  // @ts-expect-error — an independent value of the same union is not a witness
  selected.get(other)
  // @ts-expect-error — a module's possible output is reserved in its child scopes
  selected.registerValue('a', false)
  // @ts-expect-error — the flattened graph excludes possible services
  type Advertised = Container.Resolve<typeof selected>['a']
  const withCompanion = new Container()
    .registerAsyncFactory(key, async () => 42, [], 'scoped', 'deferred')
  const deferred: AsyncLazy<number> = withCompanion.createScope().get('deferred')
  // @ts-expect-error — the possible primary is not in the ready async keys
  withCompanion.getAsync('a')
  void [fixed, fresh, definite, deferred]
}

// Exports exercise inference when an application emits its own declarations
export function buildDynamic(key: 'a' | 'b') {
  return new Container().registerValue('-1', 42)
    .use((c) => c.registerValue(key, true))
    .createScope()
}

export function buildGeneric<const K extends string | symbol>(key: K) {
  return new Container().registerValue(key, 42)
}

const genericLiteral: 42 = buildGeneric('literal').get('literal')
const symbolKey: unique symbol = Symbol('literal')
const genericSymbol: 42 = buildGeneric(symbolKey).get(symbolKey)
const numericKey = buildDynamic('a').get('-1')
const numericLiteral: 42 = numericKey
// @ts-expect-error — a numeric-looking string key retains its numeric service type
const numericString: string = numericKey
void [buildSelected, genericLiteral, genericSymbol, numericLiteral, numericString]

const lifetime: Lifetime = 'scoped'
const factoryContainer = new Container()
  .registerValue('source', 1)
  .registerFactory(
    'derived',
    (c) => c.get('source') + 1,
    ['source'],
    'singleton',
    'derivedLazy'
  )
const derived: number = factoryContainer.get('derivedLazy').get()

interface RequestContext {
  readonly requestId: string
}

class Handler {
  constructor(readonly request: RequestContext) {}
}

type RequestInputs = ScopeInputMap<{request: RequestContext}>
type RequestOutput = {
  handler: WithRequirements<Spec<Handler, 'scoped'>, 'request'>
}

const requestModule: Module<RequestInputs, RequestOutput> = (c) =>
  c.registerClass('handler', Handler, ['request'], 'scoped')

const requestRoot = new Container()
  .declareScopeInputs<{request: RequestContext}>()
  .use(requestModule)
const zeroArgumentScope: ReturnType<typeof requestRoot.createScope> =
  requestRoot.createScope()

// @ts-expect-error — ReturnType resolves to the final zero-argument overload
zeroArgumentScope.get('request')

const requestScope = requestRoot.createScope({
  request: {requestId: 'request'}
})
const handler: Handler = requestScope.get('handler')
// @ts-expect-error — optional property assignability cannot satisfy a required input with undefined
requestRoot.createScope({request: undefined})
// @ts-expect-error — pattern index signatures do not describe required finite keys
new Container().declareScopeInputs<{[key: `req-${string}`]: number}>()

const branch = new Testing().use(c => Math.random() > 0.5
  ? c.registerFactory('model', () => ({id: 1}))
  : c.registerFactory('model', () => ({name: 'test'})))
branch.override('model', {id: 1, name: 'mock'})
// @ts-expect-error — the replacement must also satisfy the branch with a name
branch.override('model', {id: 1})

function resolveSync<
  T extends DependenciesMap,
  InScope extends boolean,
  K extends Container.SyncReadyKeys<Container<T, true, InScope>>
>(container: Container<T, true, InScope>, key: K): T[K]['type'] {
  return container.get(key)
}

const syncHandler: Handler = resolveSync(requestScope, 'handler')

function resolveReady<
  T extends DependenciesMap,
  InScope extends boolean,
  K extends Container.ReadyKeys<Container<T, true, InScope>>
>(container: Container<T, true, InScope>, key: K): Promise<Awaited<T[K]['type']>> {
  return container.getAsync(key)
}

const resolvedHandler: Handler = await resolveReady(requestScope, 'handler')

class Database {}
class Repository {
  constructor(readonly database: Database) {}
}

type AsyncOutput = {database: AsyncSpec<Database>}
const databaseModule: Module<Record<never, never>, AsyncOutput> = (c) =>
  c.registerAsyncFactory('database', async () => new Database(), [])
const asyncContainer = new Container()
  .use(databaseModule)
  .registerClass('repository', Repository, ['database'])
const database: Database = await asyncContainer.getAsync('database')
const repository: Repository = await asyncContainer.getAsync('repository')

type LazyOutput = {
  database: AsyncSpec<Database>
  databaseLazy: AsyncLazySpec<Database, 'singleton'>
}
const lazyDatabaseModule: Module<Record<never, never>, LazyOutput> = (c) =>
  c.registerAsyncFactory(
    'database',
    async () => new Database(),
    [],
    undefined,
    'databaseLazy'
  )
const lazyContainer = new Container().use(lazyDatabaseModule)
const databaseLazy: AsyncLazy<Database> = lazyContainer.get('databaseLazy')
const lazyDatabase: Database = await databaseLazy.get()

const mixedDatabaseKey: 'localDatabase' | 'remoteDatabase' = Math.random() > 0.5
  ? 'localDatabase'
  : 'remoteDatabase'
const mixedContainer = new Container()
  .registerValue('localDatabase', new Database())
  .registerAsyncFactory('remoteDatabase', async () => new Database(), [])
  .registerClass(
    'repository',
    Repository,
    [mixedDatabaseKey],
    'singleton',
    'repositoryLazy'
  )
const mixedRepositoryLazy: Lazy<Repository> | AsyncLazy<Repository> =
  mixedContainer.get('repositoryLazy')

function acceptsSyncCompanion(
  container: Container<{
    clock: Spec<Database, 'singleton'>
    clockLazy: LazySpec<Database, 'singleton'>
  }>
): void {
  container.get('clockLazy')
}

// @ts-expect-error — declarative async keys are not accepted by get()
asyncContainer.get('database')
// @ts-expect-error — async status propagates through registerClass()
asyncContainer.get('repository')

void handler
void syncHandler
void resolvedHandler
void database
void repository
void lazyDatabase
void mixedRepositoryLazy
void acceptsSyncCompanion
void lifetime
void derived

// Module requirements and outputs must stay checked through the published
// declarations, as module-diagnostics.test.ts checks them against src/.
type ConfigRequirement = {config: Spec<{env: string}>}
type ServiceOutput = {service: Spec<{run(): void}>}

const serviceModule: Module<ConfigRequirement, ServiceOutput> = (c) =>
  c.registerValue('service', {run() {}})

// @ts-expect-error — `config` is a module requirement the container lacks
new Container().use(serviceModule)

// @ts-expect-error — the registered `config.env` must be a string
new Container().registerValue('config', {env: 1}).use(serviceModule)

const configuredContainer = new Container()
  .registerValue('config', {env: 'test'})
  .registerValue('region', 'eu')
  .use(serviceModule)

const service: {run(): void} = configuredContainer.get('service')
const region: string = configuredContainer.get('region')
void service
void region

// @ts-expect-error — the module output `service` is already registered
configuredContainer.use(serviceModule)

// @ts-expect-error — the module declares `service` but never registers it
const unfulfilledModule: Module<Record<never, never>, ServiceOutput> = (c) => c
void unfulfilledModule

// Aliased and inferred modules must also apply to a graph with extra
// registrations through the published declarations.
type ServiceModule = Module<ConfigRequirement, ServiceOutput>

const aliasedServiceModule: ServiceModule = (c) =>
  c.registerValue('service', {run() {}})

const inferredServiceModule = (c: ModuleContainer<ConfigRequirement>) =>
  c.registerValue('service', {run() {}})

const mutableModule = (c: Container<ConfigRequirement>) => c
const readConfig: Module<ConfigRequirement, {}> = (c) => {
  // @ts-expect-error — a captured module parameter cannot replace requirement values
  const replace = () => c.override('config', {env: 'test'})
  void replace
  return c
}

const base = new Container()
  .registerValue('config', {env: 'test'})
  .registerValue('region', 'eu')

// @ts-expect-error — the fallback overload must not accept a full container parameter
base.use(mutableModule)
base.use(readConfig)

const aliasedService: {run(): void} = base.use(aliasedServiceModule).get('service')
const inferredService: {run(): void} = base.use(inferredServiceModule).get('service')

void aliasedService
void inferredService

// Explicit requirement and provides type arguments must keep working and
// stay checked through the published declarations.
const explicitService: {run(): void} = base
  .use<ConfigRequirement, ServiceOutput>(serviceModule)
  .get('service')
const explicitAliasedService: {run(): void} = base
  .use<ConfigRequirement, ServiceOutput>(aliasedServiceModule)
  .get('service')
const explicitInferredService: {run(): void} = base
  .use<ConfigRequirement, ServiceOutput>(inferredServiceModule)
  .get('service')

void explicitService
void explicitAliasedService
void explicitInferredService

// @ts-expect-error — `config` is a module requirement the container lacks
new Container().use<ConfigRequirement, ServiceOutput>(serviceModule)

base
  .use(serviceModule)
  // @ts-expect-error — `service` collides with the container graph
  .use<ConfigRequirement, ServiceOutput>(serviceModule)

// Every module in a union, every returned graph and every return branch must
// stay checked through the published declarations.
const branchingServiceModule = (c: ModuleContainer<ConfigRequirement>) =>
  c.get('config').env === 'test'
    ? c.registerValue('service', {run() {}}).registerValue('fixture', true)
    : c.registerValue('service', {run() {}})

// @ts-expect-error — `fixture` collides in one branch of the module
base.registerValue('fixture', false).use(branchingServiceModule)

const regionServiceModule = (c: ModuleContainer<{region: Spec<string>}>) =>
  c.registerValue('service', {run() {}})
const selectedServiceModule = Math.random() > 0.5
  ? inferredServiceModule
  : regionServiceModule

// @ts-expect-error — neither module's requirement is available
new Container().registerValue('extra', 1).use(selectedServiceModule)

const droppingServiceModule = (_c: ModuleContainer<ConfigRequirement>) =>
  new Container().registerValue('service', {run() {}})

// @ts-expect-error — the module's result drops `config`
base.use(droppingServiceModule)

// Output keys only some branches or modules register must be rejected through
// the published declarations, so later modules and registrations cannot
// silently overwrite them.
const maybeFixtureModule = (c: ModuleContainer<ConfigRequirement>) =>
  c.get('config').env === 'test'
    ? c.registerValue('fixture', true)
    : c
const fixtureModule = (c: ModuleContainer<ConfigRequirement>) =>
  c.get('config').env === 'test'
    ? c.registerValue('fixture', true)
    : c.registerValue('fixture', false)
const overwritingModule = (c: ModuleContainer<ConfigRequirement>) =>
  c.registerValue('fixture', false)
const plainModule = (c: ModuleContainer<ConfigRequirement>) => c

// @ts-expect-error — only one branch registers `fixture`
base.use(maybeFixtureModule)

// @ts-expect-error — only one module registers `fixture`
base.use(Math.random() > 0.5 ? plainModule : overwritingModule)

// @ts-expect-error — only one branch of the inline module registers `fixture`
base.use((c) => c.get('config').env === 'test' ? c.registerValue('fixture', true) : c)

const withFixture = base.use(fixtureModule)

function composeMixed(selectSync: boolean) {
  const mixed = new Container().use((c) => selectSync
    ? c.registerFactory('x', () => 1)
    : c.registerAsyncFactory('x', async () => 2, []))
  const syncModule = (c: ModuleContainer<{x: Spec<number>}>) =>
    c.registerFactory('y', (r) => r.get('x') + 1)
  const erasedSyncModule = (c: ModuleContainer<{x: Spec<number>}>): any =>
    syncModule(c)

  // @ts-expect-error — implicit modules check all async states
  mixed.use(syncModule)
  // @ts-expect-error — an erased return still carries its declared input requirements
  mixed.use(erasedSyncModule)
  const extended = mixed.use((c) => c.registerFactory('y', (r) => r.getAsync('x')))
  const y: Promise<number> = extended.get('y')
  const erased = mixed.use((c): any => c.registerValue('y', 1))
  // @ts-expect-error — erasing the return graph does not promise the new key
  erased.get('y')
  return y
}

void composeMixed
const fixture: boolean = withFixture.get('fixture')
void fixture

// @ts-expect-error — `fixture` collides with the container graph
withFixture.use(overwritingModule)

// @ts-expect-error — `fixture` collides with the container graph
withFixture.registerValue('fixture', false)

const dynamicSymbol = Symbol('runtimeKey')
const dynamicGraph = new Container()
  .registerValue('name', 'Ada')
  .registerValue(dynamicSymbol, 42)
function isDynamicSymbol(key: string | symbol): key is typeof dynamicSymbol {
  return key === dynamicSymbol
}

function readDynamic(key: string | symbol): 'Ada' | 42 | undefined {
  if (dynamicGraph.has(key)) {
    // @ts-expect-error runtime visibility cannot add a TypeScript key
    dynamicGraph.get(key)
    if (key === 'name' || isDynamicSymbol(key)) return dynamicGraph.get(key)
  }
  return undefined
}
void readDynamic

const replaceable = new Testing()
  .registerFactory('port', (): number => 80)
  .registerFactory('host', (): string => 'localhost')
  .registerFactory('timeout', (): number => 30)
  .registerFactory('choice', (): number | string => 'auto')

function replace(key: 'port' | 'host', numberKey: 'port' | 'timeout', value: number | string) {
  // @ts-expect-error — 'port' requires a number even when the key may be 'host'
  replaceable.override(key, 'test')
  if (key === 'port') replaceable.override(key, 8080)
  const chained: typeof replaceable = replaceable.override(numberKey, 8080)
  return chained.override('choice', value)
}
void replace

const appModule = ((c) => c.registerFactory('number', () => 1)) satisfies
  Module<{}, {number: Spec<number>}>
const testing = new Testing().use(appModule)
const typed: Container<{number: Spec<number>}> = testing
testing.override('number', 2)
const published: Module<{}, {number: Spec<number>}> = appModule
const publishedTesting = new Testing().use(published)
type PublishedGraph = {number: Spec<number> & Testing.ReadOnlyModuleOutput}
const annotatedTesting: Testing<PublishedGraph> = publishedTesting
// @ts-expect-error — publishing a read contract erases the override capability
annotatedTesting.override('number', 2)
const check: number = typed.get('number')
// @ts-expect-error — even with customConditions, the root declaration excludes override
typed.override('number', 3)
// @ts-expect-error — the constructor no longer accepts runtime options
new Container({fast: true})
// @ts-expect-error — a concrete graph must be built through fluent operations
new Testing<{number: Spec<number>}>()
void check

interface Writer { write(): string }
class FileWriter implements Writer {
  path = 'test'
  write() { return this.path }
}
const writerModule: Module<{}, {writer: Spec<Writer, 'scoped'>}> =
  c => c.registerClass('writer', FileWriter, [], 'scoped')

const writerRoot = new Container().use(writerModule)
  .registerAsyncFactory('text', writer => writer.write(), ['writer'], 'transient')
// @ts-expect-error — neither a scoped registration nor its consumer can resolve on the root
writerRoot.get('writer')
const text: Promise<string> = writerRoot.createScope().getAsync('text')
void text

function optionalScopeInputs(
  maybeMissing: {input?: number},
  accepted: {input?: number | undefined}
) {
  const root = new Container().declareScopeInputs<{input: number}>()
  // @ts-expect-error — without exactOptionalPropertyTypes, optional input can be present as undefined
  root.createScope(maybeMissing)
  // @ts-expect-error — choosing a subset of keys does not bypass input validation
  root.createScope<never, {input?: number}>(maybeMissing)
  root.createScope({}).createScope({input: 2})
  const acceptsUndefined = new Container().declareScopeInputs<{input: number | undefined}>()
  const scope = acceptsUndefined.createScope(accepted)
  // @ts-expect-error — an optional key may still be absent
  scope.get('input')
  acceptsUndefined.createScope({input: undefined}).get('input')
}
void optionalScopeInputs

const acceptsCallbackInput = new Container().declareScopeInputs<{
  callback: (value: number) => number
}>().createScope({callback: value => value + 1})
const callbackValue: number = acceptsCallbackInput.get('callback')(1)
void callbackValue

type SyncBranch = Container<{common: Spec<number>; localOnly: Spec<number>; mixed: Spec<number>}>
type AsyncBranch = Container<{common: Spec<number>; mixed: AsyncSpec<number>}>
const readyInBoth: Container.ReadyKeys<SyncBranch | AsyncBranch> = 'mixed'
const syncInBoth: Container.SyncReadyKeys<SyncBranch | AsyncBranch> = 'common'
// @ts-expect-error — this key is missing from one graph
const branchOnly: Container.ReadyKeys<SyncBranch | AsyncBranch> = 'localOnly'
// @ts-expect-error — the other branch requires getAsync()
const notAlwaysSync: Container.SyncReadyKeys<SyncBranch | AsyncBranch> = 'mixed'
void [readyInBoth, syncInBoth, branchOnly, notAlwaysSync]

declare function overloadedFactory(reader: {has(key: string): boolean}): string
declare function overloadedFactory(): number
const factories = new Container()
  .registerFactory('text', overloadedFactory)
  .registerFactory('selectedText', overloadedFactory, [], undefined, 'later')
const factoryText: string = factories.get('text')
const later: string = factories.get('later').get()
// @ts-expect-error — InferDI always passes a reader
factories.get('selectedText').toFixed()
void [factoryText, later]

declare function numericFactory(): number
declare function numericFactory(id: number): string
// @ts-expect-error — the reader matches neither overload
new Container().registerFactory('numeric', numericFactory)
