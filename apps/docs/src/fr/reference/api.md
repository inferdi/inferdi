---
description: "Consulte l’API du cœur d’InferDI pour TypeScript. Retrouve les méthodes pour enregistrer et résoudre des services, créer des scopes et libérer des ressources."
---

# Résumé de l’API

Cette page résume l’API publique du cœur. Les définitions génériques exactes figurent dans le README du paquet et les déclarations TypeScript.

## Conteneur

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

`new Container()` démarre avec un graphe vide. Construis le graphe avec les méthodes d’enregistrement et utilise `Container<Graph>` pour décrire un conteneur déjà configuré.

## Choix du runtime {#container-options}

Avec npm, `@inferdi/inferdi` sélectionne le runtime de développement lorsque le chargeur active la condition `development`. Sinon, il charge le runtime de production. Les déclarations de la racine exposent la même API applicative dans les deux cas. La racine JSR utilise la production.

Sélectionne explicitement le runtime avec `@inferdi/inferdi/production` ou `@inferdi/inferdi/development`. Dans un même format de module, `@inferdi/inferdi/testing` fournit le même constructeur que `/development`, avec `.override()`.

## Méthodes d’enregistrement

| Méthode | Entrée du callback | Type du graphe | Résolution |
|---|---|---|---|
| `registerClass` | arguments du constructeur issus de `deps` | `Spec` ou `AsyncSpec` propagé | `get` ou `getAsync` |
| `registerFactory(key, factory, ...)` | résolveur en lecture seule filtré par durée de vie | `Spec` du résultat de la fabrique | `get` |
| `registerFactory(key, factory, deps, ...)` | résolveur limité à `deps` | `Spec` avec exigences | `get` |
| `registerAsyncFactory` | valeurs positionnelles ; attente des dépendances asynchrones déclaratives | `AsyncSpec<Awaited<ReturnType>>` | `getAsync` |
| `registerValue` | aucune | `Spec` singleton appartenant à l’appelant | `get` |

[Fabriques](../core/factories) explique quelles surcharges contribuent au résultat inféré et comment un type de service explicite modifie la vérification.

`registerClass`, `registerFactory` et `registerAsyncFactory` acceptent `singleton`, `scoped` et `transient`. Un compagnon de `registerFactory` exige une durée de vie explicite, y compris `'singleton'`. `registerValue` est toujours singleton et reste externe au conteneur.

Un `lazyKey` sur `registerClass` ou `registerFactory` ajoute un `LazySpec` géré. Une classe devenue asynchrone ajoute plutôt un `AsyncLazySpec`. Un `registerFactory` de valeur promesse reste un `Spec<Promise<T>>` synchrone et son compagnon reste `Lazy<Promise<T>>`. Utilise `registerAsyncFactory` pour stocker le type final du service dans le graphe.

`registerClass`, `registerFactory` et `registerAsyncFactory` acceptent `Lifetime | undefined`. Avec `undefined`, la durée de vie singleton s’applique par défaut. Le compilateur examine jusqu’aux huit dernières surcharges publiques du constructeur. Pour utiliser une signature antérieure, passe le constructeur par une variable typée avec cette signature.

`registerAsyncFactory` accepte les mêmes durées de vie et un cinquième argument `lazyKey` facultatif. Il enregistre le type final comme `AsyncSpec` ; son compagnon est `AsyncLazySpec<Awaited<ReturnType>, L>`. Les classes dépendant de la cible héritent de son état asynchrone, mais les consommateurs de l’enveloppe restent synchrones. Utilise `getAsync()` pour la cible et `get()` pour l’enveloppe.

`registerAsyncFactory` et les appels `registerClass` dont le tuple peut choisir une clé asynchrone exigent des dépendances readonly. InferDI mémorise l’ordre des clés de dépendance lors de l’enregistrement. Les littéraux en ligne sont inférés readonly ; les appels `registerClass` purement synchrones restent compatibles avec les tuples mutables.

`registerFactory` avec `deps` et `registerAsyncFactory` utilisent le même ordre d’arguments mais des contrats de callback différents : le premier reçoit un résolveur limité à `deps`, le second les valeurs selon leur position.

```ts
registerFactory(key, resolverFactory, deps, lifetime, lazyKey)
registerAsyncFactory(key, valueFactory, deps, lifetime, lazyKey)
```

Le développement refuse les substitutions de services en cours de création ou en cache. Il peut aussi les refuser si un consommateur en cache a déjà lu la dépendance, même si celle-ci est transient. Certaines lectures terminées ne laissent aucune trace permettant de bloquer la substitution. Construis un nouveau graphe ou scope si un test exige une autre dépendance.

La valeur de remplacement doit être compatible avec chaque enregistrement possible des clés choisies. Un seul `Spec<number | string>` accepte les deux types. Si des branches distinctes enregistrent `Spec<number>` et `Spec<string>`, choisis le remplacement dans la branche qui construit le graphe concret.

Un appel avec une clé de type union, un type large `string` ou `symbol`, ou un motif comme `` `plugin:${string}` `` enregistre une seule clé concrète. Le graphe réserve tous les candidats pour détecter les collisions. La résolution typée, les dépendances, les remplacements et les types utilitaires de services utilisent les clés connues. La clé principale et sa clé lazy sont traitées séparément. Un module nommé peut déclarer des sorties possibles avec `Module<Requirements, Provides, PossibleKeys>`.

## Entrées de scope et résolution

`declareScopeInputs<Inputs>()` ajoute des entrées scoped uniquement dans les types. `createScope(inputs)` fournit un sous-ensemble des valeurs manquantes et renvoie un conteneur dont les clés prêtes reflètent les propriétés obligatoires fournies. Les valeurs restent sous la responsabilité de l’application.

| API | Clés acceptées |
|---|---|
| `get()` | clés prêtes sans `AsyncSpec` |
| `getAsync()` | toutes les clés prêtes synchrones et asynchrones déclaratives |
| `has()` | toute chaîne ou symbole ; prouve seulement l’enregistrement |

Un scope enfant peut observer avec `.has()` un enregistrement tardif chez un ancêtre, même si la clé est absente de son graphe statique.

L’enregistrement capture les clés des dépendances dans l’ordre. Modifier ensuite le tableau d’origine du constructeur ou de la fabrique asynchrone ne change pas la résolution.

`has()` ne prouve ni la disponibilité ni le mode synchrone. Les entrées de scope déclarées ne sont pas des enregistrements : `has()` renvoie `false` pour elles même après fourniture via `createScope(inputs)`. Voir [Entrées de scope](../core/scope-inputs) et [Dépendances asynchrones](../core/async-dependencies).

## Types de l’espace de noms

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

| Type | Utilisation |
|---|---|
| `Container.ReadyKeys<C>` | Extrait les clés dont les exigences d’entrées sont satisfaites, pour les appels génériques à `getAsync`. |
| `Container.SyncReadyKeys<C>` | Extrait les clés prêtes non asynchrones pour les appels génériques à `get`. |
| `Container.Resolve<C>` | Extrait une table plate `{ key: Value }` du conteneur construit. |
| `Container.ResolveUnwrapped<C>` | Comme `Resolve`, mais déballe distributivement les `LazySpec` et `AsyncLazySpec` gérés vers `T` ; les enveloppes non gérées restent intactes. |
| `Container.UnwrappedValue<C, K>` | Extrait un seul type de service déballé. |
| `Container.Providers<C>` | Produit une table de fonctions de fourniture pour les tests ; exclut les entrées de scope déclarées. |

Les résolveurs génériques v6 doivent préserver les clés acceptées. Utilise `Container.SyncReadyKeys<C>` avec `get()` et `Container.ReadyKeys<C>` avec `getAsync()` au lieu d’un `keyof T` sans contrainte.

## Types publics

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

Consulte [Modules](../core/modules) pour les contrats des modules nommés et leurs remplacements en test.

Le développement refuse les conflits avec les enregistrements visibles et les entrées de scope déjà fournies, y compris lors d’un enregistrement tardif chez un ancêtre.

`LazySpec` et `AsyncLazySpec` portent un discriminant de mode privé uniquement dans les types publiés. Utilise ces interfaces nommées pour les compagnons gérés dans les formes explicites de `Container` et `Module`. Ce discriminant n’a pas de champ à l’exécution et n’est pas exporté.

`Spec`, `AsyncSpec`, `LazySpec` et `AsyncLazySpec` décrivent les entrées du graphe de types. Leurs champs ne sont pas ajoutés aux valeurs de services résolues.

`ScopeInputMap<M>` transforme les propriétés obligatoires finies, chaînes et symboles, en entrées scoped. Il refuse les clés facultatives ou numériques, les signatures d’index larges et les unions d’ensembles de clés différents. `WithRequirements<S, K>` attache les clés d’entrée requises à une entrée du graphe, notamment aux sorties de modules nommés. Les définitions conditionnelles exactes restent dans les déclarations publiées.

## Formes des API d’adaptateurs

### Adaptateurs HTTP

Les adaptateurs Fastify, Hono, Koa, Express et les deux adaptateurs Elysia fournissent les exports suivants.

- la fonction d’intégration, comme `inferdiFastify`
- `skipInferdiDispose`
- `MaybePromise`
- les utilitaires structurels `InferdiScope`, `InferdiRoot` et `InferdiScopeOf`
- les types d’options et de contexte propres au framework

Les deux adaptateurs Elysia exportent `inferdiElysia`. L’[adaptateur pour Elysia 1 (`@inferdi/elysia`)](../adapters/elysia) pour Elysia `^1.4.20` expose le conteneur sous `context.di`. L’[adaptateur pour Elysia 2 (`@inferdi/elysia2`)](../adapters/elysia2) pour `^2.0.0-rc.7` l’expose sous `context.di.scope` et exporte le type `InferdiElysiaBinding` pour cette propriété.

### Adaptateur React

- `@inferdi/react` exporte `inferdiReact`, `InferdiReactBinding`, `InferdiStableSyncKey`, `InferdiStableAsyncKey`. La liaison fournit `Provider`, `useContainer`, `useService`, `useAsyncService` et `useAsyncServices`.
- `@inferdi/react/scopes` exporte `inferdiReactScope`, `InferdiReactScopeBinding<Scope, Input>`, `InferdiReactScopeOptions<Parent, Scope, Input>`. La liaison enfant fournit aussi `ScopeProvider`.

Consulte les pages des adaptateurs pour les noms exacts et les détails de cycle de vie.

