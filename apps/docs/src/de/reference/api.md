---
description: "API-Referenz für den InferDI-Kern in TypeScript. Finde Methoden zum Registrieren und Auflösen von Diensten, Erstellen von Scopes und Freigeben von Ressourcen."
---

# API-Übersicht

Diese Seite fasst die öffentliche Kern-API zusammen. Die exakten generischen Definitionen stehen in der Paket-README und den TypeScript-Deklarationen.

## Container

```ts
import {
  Container,
  type DependenciesMap,
  type Lazy,
  type AsyncLazy,
  type LazySpec,
  type AsyncLazySpec,
  type AsyncSpec,
  type Module,
  type Lifetime,
  type ScopeInputMap,
  type Spec,
  type SpecMap,
  type WithRequirements,
  type WithScope,
  type ModuleContainer
} from '@inferdi/inferdi'
```

```ts
class Container<T extends DependenciesMap = Record<never, never>> {
  constructor()

  declareScopeInputs<Inputs>()
  registerClass(key, Ctor, deps, lifetime?, lazyKey?)
  registerFactory(key, factory, lifetime?)
  registerFactory(key, factory, lifetime, lazyKey)
  registerFactory(key, factory, deps, lifetime?)
  registerFactory(key, factory, deps, lifetime, lazyKey)
  registerAsyncFactory(key, factory, deps, lifetime?, lazyKey?)
  registerValue(key, value)
  use(fn)

  createScope(inputs?)
  get(syncReadyKey)
  getAsync(readyKey): Promise
  has(key: string | symbol): boolean

  get disposed(): boolean
  dispose(): Promise<void>
  [Symbol.dispose](): void
  [Symbol.asyncDispose](): Promise<void>
}
```

`new Container()` beginnt mit einem leeren Graphen. Baue ihn mit Registrierungsmethoden auf. `Container<Graph>` beschreibt einen bereits aufgebauten Container.

## Laufzeit auswählen {#container-options}

Bei npm wählt `@inferdi/inferdi` die Entwicklungslaufzeit, wenn der Loader die Bedingung `development` aktiviert. Andernfalls gilt die Produktionslaufzeit. Die Typdeklarationen des Haupteinstiegs stellen in beiden Fällen die Anwendungs-API bereit. Der JSR-Haupteinstieg verwendet die Produktionslaufzeit.

Mit `@inferdi/inferdi/production` und `@inferdi/inferdi/development` lässt sich die Laufzeit ausdrücklich wählen. Innerhalb von ESM beziehungsweise CJS stellt `@inferdi/inferdi/testing` denselben Konstruktor samt `.override()` wie `/development` bereit.

## Registrierungsmethoden

| Methode | Callback-Eingabe | Graphentyp | Auflösung |
|---|---|---|---|
| `registerClass` | Konstruktorargumente aus `deps` | `Spec` oder propagierter `AsyncSpec` | `get` oder `getAsync` |
| `registerFactory(key, factory, ...)` | schreibgeschützter, nach Lebensdauer gefilterter Resolver | `Spec` des Factory-Ergebnisses | `get` |
| `registerFactory(key, factory, deps, ...)` | auf `deps` beschränkter Resolver | `Spec` mit Anforderungen | `get` |
| `registerAsyncFactory` | positionsgebundene Werte; deklarative Async-Abhängigkeiten werden abgewartet | `AsyncSpec<Awaited<ReturnType>>` | `getAsync` |
| `registerValue` | keine | extern verwalteter Singleton-`Spec` | `get` |

Unter [Factories](../core/factories) steht, welche Überladungen zum abgeleiteten Ergebnis beitragen und wie explizite Servicetypen die Prüfung beeinflussen.

`registerClass`, `registerFactory` und `registerAsyncFactory` akzeptieren `singleton`, `scoped` und `transient`. Ein Begleiter von `registerFactory` erfordert eine explizite Lebensdauer, auch bei `'singleton'`. `registerValue` ist stets Singleton und bleibt extern verwaltet.

Ein `lazyKey` bei `registerClass` oder `registerFactory` ergänzt einen verwalteten `LazySpec`. Bei asynchron propagierten Klassen entsteht stattdessen `AsyncLazySpec`. Ein Promise-Wert von `registerFactory` bleibt synchroner `Spec<Promise<T>>`, sein Begleiter bleibt `Lazy<Promise<T>>`. Soll der Graph den fertigen Servicetyp speichern, nutze `registerAsyncFactory`.

`registerClass`, `registerFactory` und `registerAsyncFactory` akzeptieren `Lifetime | undefined`. Bei `undefined` gilt die Standardlebensdauer Singleton. Die Typprüfung berücksichtigt bis zu acht der letzten öffentlichen Konstruktorüberladungen. Verwende für eine frühere Signatur eine Variable, die mit dieser Signatur typisiert ist.

`registerAsyncFactory` akzeptiert dieselben Lebensdauern und optional ein fünftes Argument `lazyKey`. Es speichert den fertigen Servicetyp als `AsyncSpec`; der Begleiter ist `AsyncLazySpec<Awaited<ReturnType>, L>`. Abhängige Klassen übernehmen den Async-Status des Ziels; Verbraucher des Wrappers bleiben synchron. Nutze `getAsync()` für das Ziel und `get()` für den Wrapper.

`registerAsyncFactory` und `registerClass` mit möglicherweise asynchronen Schlüsseln verlangen readonly Abhängigkeitstupel. InferDI hält die Reihenfolge der Abhängigkeitsschlüssel bei der Registrierung fest. Inline-Literale ergeben readonly Tupel; rein synchrone `registerClass`-Aufrufe bleiben mit veränderbaren Tupeln kompatibel.

`registerFactory` mit `deps` und `registerAsyncFactory` verwenden dieselbe Argumentreihenfolge, aber verschiedene Callback-Verträge: Die erste Form liefert einen auf `deps` beschränkten Resolver, die zweite positionsgebundene Werte.

```ts
registerFactory(key, resolverFactory, deps, lifetime, lazyKey)
registerAsyncFactory(key, valueFactory, deps, lifetime, lazyKey)
```

Die Entwicklungslaufzeit verweigert Overrides für Dienste in Erstellung oder im Cache. Ein Override kann auch scheitern, wenn ein gecachter Consumer die Abhängigkeit gelesen hat, selbst bei transienten Abhängigkeiten. Manche abgeschlossenen Lesevorgänge hinterlassen keine Spur, die ein Override sperren könnte. Baue einen neuen Graphen oder Scope, wenn ein Test eine andere Abhängigkeit braucht.

Der Ersatzwert muss zu jeder möglichen Registrierung der gewählten Schlüssel passen. Eine einzelne `Spec<number | string>` akzeptiert beide Typen. Registrieren zwei Zweige getrennt `Spec<number>` und `Spec<string>`, wähle den Ersatzwert im Zweig mit dem konkreten Graphen.

Ein Aufruf mit einem Union-Typ, einem breiten `string`- oder `symbol`-Typ oder einem Muster wie `` `plugin:${string}` `` registriert einen konkreten Schlüssel. Der Graph reserviert alle Kandidaten für die Kollisionsprüfung. Typisierte Auflösung, Abhängigkeiten, Overrides und Hilfstypen für Service-Maps verwenden bekannte Schlüssel. Primär- und Lazy-Schlüssel werden getrennt betrachtet. Benannte Module können mögliche Ausgaben über `Module<Requirements, Provides, PossibleKeys>` angeben.

## Scope-Eingaben und Auflösung

`declareScopeInputs<Inputs>()` ergänzt rein typseitige scoped Einträge. `createScope(inputs)` liefert beliebige Teilmengen fehlender Werte; der zurückgegebene Typ berücksichtigt die bereitgestellten Pflichtfelder. Eingabewerte bleiben anwendungseigen.

| API | Zulässige Schlüssel |
|---|---|
| `get()` | bereite Schlüssel ohne `AsyncSpec` |
| `getAsync()` | alle bereiten synchronen und deklarativ asynchronen Schlüssel |
| `has()` | beliebige Strings oder Symbole; bestätigt nur die Registrierung |

Ein Kind-Scope kann mit `.has()` eine spätere Registrierung bei einem Vorfahren sehen, auch wenn der Schlüssel in seinem statischen Graphen fehlt.

Bei der Registrierung werden die Abhängigkeitsschlüssel in ihrer Reihenfolge festgehalten. Spätere Änderungen am ursprünglichen Array des Konstruktors oder der asynchronen Factory wirken sich nicht auf die Auflösung aus.

`has()` beweist weder Bereitschaft noch Synchronität. Deklarierte Scope-Eingaben sind keine Registrierungen: `has()` liefert für sie auch dann `false`, wenn `createScope(inputs)` ihren Wert bereitgestellt hat. Siehe [Scope-Eingaben](../core/scope-inputs) und [Asynchrone Abhängigkeiten](../core/async-dependencies).

## Namespace-Typen

```ts
namespace Container {
  type Scope<Graph>
  type KeyReservation<K>
  type ReadyKeys<C>
  type SyncReadyKeys<C>
  type Resolve<C>
  type ResolveUnwrapped<C>
  type UnwrappedValue<C, K>
  type Providers<C>
}
```

| Typ | Verwendung |
|---|---|
| `Container.ReadyKeys<C>` | Schlüssel mit erfüllten Scope-Anforderungen; für generische Aufrufe von `getAsync`. |
| `Container.SyncReadyKeys<C>` | Bereite nichtasynchrone Schlüssel für generische Aufrufe von `get`. |
| `Container.Resolve<C>` | Flache Abbildung `{ key: Value }` eines fertigen Containers. |
| `Container.ResolveUnwrapped<C>` | Wie `Resolve`, entpackt verwaltete `LazySpec`- und `AsyncLazySpec`-Einträge distributiv zu `T`; unverwaltete Wrapper bleiben unverändert. |
| `Container.UnwrappedValue<C, K>` | Ein einzelner entpackter Servicetyp. |
| `Container.Providers<C>` | Abbildung auf Provider-Funktionen für Tests; deklarierte Scope-Eingaben sind ausgeschlossen. |

Generische v6-Resolver müssen die erlaubte Schlüsselmenge erhalten. Nutze `Container.SyncReadyKeys<C>` mit `get()` und `Container.ReadyKeys<C>` mit `getAsync()` statt unbeschränktem `keyof T`.

## Öffentliche Typen

```ts
type Lazy<T> = { readonly get: () => T }
type AsyncLazy<T> = { readonly get: () => Promise<T> }
type Lifetime = 'singleton' | 'scoped' | 'transient'
type DependenciesMap = Record<
  string | symbol,
  Spec<unknown, Lifetime> | AsyncSpec<unknown, Lifetime>
>

interface Spec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: false
}

interface AsyncSpec<V, L extends Lifetime = 'singleton'> {
  readonly type: V
  readonly lifetime: L
  readonly async: true
}

interface LazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<Lazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

interface AsyncLazySpec<V, TargetLifetime extends Lifetime>
  extends Spec<AsyncLazy<V>, 'transient'> {
  readonly lazyOf: TargetLifetime
}

type SpecMap<M, L extends Lifetime = 'singleton'> = {
  [P in keyof M]: Spec<M[P], L>
}
```

Die Verträge benannter Module und ihrer Test-Overrides stehen unter [Module](../core/modules).

Die Entwicklungslaufzeit verweigert Kollisionen mit sichtbaren Registrierungen und bereitgestellten Scope-Eingaben, auch bei späteren Registrierungen in Vorfahren.

`LazySpec` und `AsyncLazySpec` tragen in den veröffentlichten Deklarationen einen privaten, rein typseitigen Modus-Diskriminanten. Verwende diese benannten Interfaces für verwaltete Begleiter in expliziten `Container`- und `Module`-Typen. Der Diskriminant hat kein Laufzeitfeld und wird nicht exportiert.

`Spec`, `AsyncSpec`, `LazySpec` und `AsyncLazySpec` beschreiben Einträge des Typgraphen. Ihre Felder werden aufgelösten Servicewerten nicht als Eigenschaften hinzugefügt.

`ScopeInputMap<M>` bildet endliche verpflichtende String- und Symboleigenschaften auf scoped Eingaben ab. Es verbietet optionale oder numerische Schlüssel, breite Indexsignaturen und Unions unterschiedlicher Schlüsselmengen. `WithRequirements<S, K>` ergänzt benötigte Eingabeschlüssel an einem Grapheneintrag, etwa in benannten Modulausgaben. Die genauen bedingten Typdefinitionen stehen in den veröffentlichten Deklarationen.

## Adapter-APIs

### HTTP-Adapter

Die Adapter für Fastify, Hono, Koa, Express und beide Elysia-Versionen haben die folgenden Exporte.

- die Integrationsfunktion, etwa `inferdiFastify`
- `skipInferdiDispose`
- `MaybePromise`
- die strukturellen Helfertypen `InferdiScope`, `InferdiRoot` und `InferdiScopeOf`
- frameworkspezifische Options- und Kontexttypen

Beide Elysia-Adapter exportieren `inferdiElysia`. Der [Elysia-1-Adapter (`@inferdi/elysia`)](../adapters/elysia) für Elysia `^1.4.20` stellt den Container unter `context.di` bereit. Der [Elysia-2-Adapter (`@inferdi/elysia2`)](../adapters/elysia2) für `^2.0.0-rc.7` stellt ihn unter `context.di.scope` bereit und exportiert für das Feld den Typ `InferdiElysiaBinding`.

### React-Adapter

- `@inferdi/react` exportiert `inferdiReact`, `InferdiReactBinding`, `InferdiStableSyncKey`, `InferdiStableAsyncKey`. Die Bindung enthält `Provider`, `useContainer`, `useService`, `useAsyncService` und `useAsyncServices`.
- `@inferdi/react/scopes` exportiert `inferdiReactScope`, `InferdiReactScopeBinding<Scope, Input>`, `InferdiReactScopeOptions<Parent, Scope, Input>`. Die Kind-Bindung enthält zusätzlich `ScopeProvider`.

Die Adapterseiten nennen die exakten Namen und Lebenszyklusdetails.
