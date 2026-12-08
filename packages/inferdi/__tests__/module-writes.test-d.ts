import {
  Container, type AsyncSpec, type Module, type ModuleContainer, type ScopeInputMap,
  type Spec, type WithRequirements
} from '../src/production'
import {Container as Testing} from '../src/testing'

interface Auth {
  id: string
}

interface VerifiedAuth extends Auth {
  verify(): boolean
}

const auth: Auth = {id: 'request'}
const verified: VerifiedAuth = {...auth, verify: () => true}

type Checked = {checked: WithRequirements<Spec<boolean, 'scoped'>, 'auth'>}
type Input<M extends Auth> = ScopeInputMap<{auth: M}> & Checked

const checkScopeInput = (view: ModuleContainer<{}>) => view
  .declareScopeInputs<{auth: VerifiedAuth}>()
  .registerFactory('checked', reader => reader.get('auth').verify(), ['auth'], 'scoped')

// @ts-expect-error — a scope input is a write contract
const widenedInput: Module<{}, Input<Auth>> = checkScopeInput
// @ts-expect-error — explicit provides cannot hide a narrower input
new Container().use<{}, Input<Auth>>(checkScopeInput)
// @ts-expect-error — a structural return annotation cannot widen the input either
const widenedInputView: (view: ModuleContainer<{}>) => ModuleContainer<Input<Auth>> = checkScopeInput

const exactInput: Module<{}, Input<VerifiedAuth>> = checkScopeInput
const root = new Container().use(view => view.use(exactInput))
// @ts-expect-error — the nested module still needs the verified input
root.createScope({auth})
// @ts-expect-error — the module result stays unready until provision
root.createScope().get('checked')
const checked: boolean = root.createScope().createScope({auth: verified}).get('checked')

type Public = {
  remote: AsyncSpec<Auth, 'scoped'>
  checked: AsyncSpec<boolean, 'scoped'>
}
const registerServices = (view: ModuleContainer<{}>) => view
  .registerAsyncFactory('remote', (): VerifiedAuth => verified, [], 'scoped')
  .registerAsyncFactory('checked', value => value.verify(), ['remote'], 'scoped')

const named: Module<{}, Public> = registerServices
const inferred = new Testing().use(registerServices).createScope()
inferred.override('remote', verified)
// @ts-expect-error — the inferred module protects its concrete dependency type
inferred.override('remote', auth)

const checkedNamed = registerServices satisfies Module<{}, Public>
new Testing().use(checkedNamed).createScope().override('remote', verified)

const annotated = new Testing().use(named)
const branch = annotated.createScope()
const readable: Promise<Auth> = branch.getAsync('remote')
// @ts-expect-error — the named output carries a read type only
branch.override('remote', auth)
// @ts-expect-error — the original write type was erased by the annotation
branch.override('remote', verified)
// @ts-expect-error — declared async mode survives publishing the output
branch.get('remote')
// @ts-expect-error — scoped outputs remain unavailable from the root
annotated.getAsync('remote')
// @ts-expect-error — a structural assignment cannot restore write access
const restored: Testing.Scope<Public> = branch
// Unrestricted application consumers can still use the published graph.
const appScope: Container.Scope<Public> = branch

const explicit = new Testing().use<{}, Public>(registerServices).createScope()
// @ts-expect-error — choosing a broader Provides type also erases writes
explicit.override('remote', auth)
// @ts-expect-error — structural widening of a concrete module view cannot authorize writes
const widenedView: (view: ModuleContainer<{}>) => ModuleContainer<Public> = registerServices
// @ts-expect-error — an erased module view cannot become a concrete module view
const restoredView: (view: ModuleContainer<{}>) => ModuleContainer<Public> = named

const known = new Testing()
  .registerAsyncFactory('remote', (): Auth => auth, [], 'scoped')
  .registerAsyncFactory('checked', () => true, [], 'scoped')
const knownScope = known.createScope()
const replaceRemote = knownScope.override<'remote'>
// @ts-expect-error — borrowing a method cannot restore erased writes
replaceRemote.call(branch, 'remote', auth)
// @ts-expect-error — borrowing a fluent method cannot restore them on its result
known.createScope.call(annotated)

const nested = new Testing().registerFactory('direct', (): Auth => auth)
  .use(view => view.use(named)).createScope()
nested.override('direct', auth)
// @ts-expect-error — a union key cannot select a read-only output
nested.override<'direct' | 'remote'>('direct', auth)
// @ts-expect-error — a nested use preserves erased output write types
nested.override('remote', auth)

function chooseModule(flag: boolean) {
  const c = new Testing().use(flag ? named : registerServices).createScope()
  // @ts-expect-error — a single erased branch prevents a safe override
  c.override('remote', verified)
  return c.getAsync('remote')
}

const readsInput = (view: ModuleContainer<ScopeInputMap<{auth: Auth}>>) =>
  view.registerFactory('id', reader => reader.get('auth').id, ['auth'], 'scoped')
const input = new Container().declareScopeInputs<{auth: VerifiedAuth}>().use(readsInput)
const id: string = input.createScope({auth: verified}).get('id')
// @ts-expect-error — a broader requirement does not widen the existing input
input.createScope({auth})

void [widenedInput, widenedInputView, checked, readable, restored, appScope, widenedView, restoredView, chooseModule, id]
