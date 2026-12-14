# Adaptateur Koa

[`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa) est un middleware Koa v3. Il crée un scope de requête, l’expose via `ctx.state.di` et le libère lorsque la réponse Node se termine ou se ferme.

## Installation

```bash
pnpm add @inferdi/inferdi @inferdi/koa koa@^3
pnpm add -D @types/koa@^3
```

```ts
import Koa from 'koa'
import { randomUUID } from 'node:crypto'
import { Container } from '@inferdi/inferdi'
import { inferdiKoa } from '@inferdi/koa'
```

## Scope de requête

```ts
type RequestContext = {
  requestId: string
  userId?: string | undefined
  ip: string
}

class Users {
  constructor(readonly request: RequestContext) {}

  profile(id: string) {
    return { id, userId: this.request.userId }
  }
}

const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')
const openRequestScope = (request: RequestContext) =>
  root.createScope({ request })

const app = new Koa().use(inferdiKoa({
  container: root,
  createScope: (_root, ctx) => openRequestScope({
    requestId: randomUUID(),
    userId: ctx.get('x-user-id') || undefined,
    ip: ctx.ip
  })
}))

app.use(async (ctx) => {
  const id = ctx.path.split('/').pop() ?? ''
  ctx.body = await ctx.state.di.get('users').profile(id)
})
```

## Clé d’état personnalisée

Utilise `requestScope` si un middleware amont utilise déjà `di`. Les deux valeurs gardent leur propre type dans le handler.

```ts
const app = new Koa<{di: string}>()
  .use(async (ctx, next) => {
    ctx.state.di = 'upstream'
    await next()
  })
  .use(inferdiKoa({
    container: root,
    key: 'requestScope',
    createScope: (_root, ctx) => openRequestScope({
      requestId: randomUUID(),
      userId: ctx.get('x-user-id') || undefined,
      ip: ctx.ip
    })
  }))
  .use(async (ctx) => {
    ctx.body = {
      source: ctx.state.di.toUpperCase(),
      user: await ctx.state.requestScope.get('users').profile('42')
    }
  })
```

L’adaptateur vérifie la clé choisie avant de créer le scope puis avant de l’exposer. Il accepte `undefined` ou une valeur munie d’une méthode `dispose()` appelable. Toute autre valeur reste en place et déclenche une erreur qui indique la clé. Si la fabrique a déjà créé un scope, l’adaptateur le libère comme pour un échec d’exposition avant de signaler le conflit. Pour cette libération, utilise l’argument `scope` de `disposeScope`. Le contexte contient toujours la valeur définie en amont.

## Options

| Option | Valeur par défaut | Description |
|---|---|---|
| `container` | obligatoire | Conteneur racine, jamais libéré par ce middleware. |
| `key` | `'di'` | Clé dans le contexte du framework. |
| `createScope` | `root.createScope()` | Création personnalisée du scope de requête. |
| `setupScope` | aucune | Après la création, avant les gestionnaires suivants. |
| `disposeScope` | `scope.dispose()` | Libération personnalisée. |
| `autoDispose` | `true` | `false`, ou un prédicat renvoyant `false`, transfère la responsabilité à l’application. |
| `onDisposeError` | `ctx.app.emit('error')` | Destinataire des erreurs de libération. |

`setupScope` peut lire le nouveau scope dans `ctx.state[key]`. Les autres champs de l’état et extensions de contexte gardent leurs types.

## Streaming

Les corps de réponse Koa en streaming ordinaires n’ont pas besoin de désactiver la libération. L’adaptateur attend `finish` ou `close`.

Utilise `skipInferdiDispose(ctx)` seulement si le code conserve volontairement le scope au-delà de la réponse HTTP, par exemple pour une tâche en arrière-plan :

```ts
import { skipInferdiDispose } from '@inferdi/koa'

app.use(async (ctx) => {
  skipInferdiDispose(ctx)
  const scope = ctx.state.di

  queue.add(async () => {
    try {
      await scope.get('jobs').run()
    } finally {
      await scope.dispose()
    }
  })

  ctx.body = { status: 'queued' }
})
```

Une erreur aval observée annule le skip lorsque la libération automatique est active. Avec `autoDispose: false`, le scope appartient à l’application après le transfert.

Un seul appel à `skipInferdiDispose(ctx)` s’applique à toutes les instances du middleware InferDI sur cette requête, même avec des clés d’état différentes. L’application doit libérer chaque scope conservé.

Les hooks de libération qui partagent une clé s’exécutent en série et chacun voit son propre scope jusqu’à sa fin. La valeur précédente est ensuite restaurée. Avec une clé dynamique, vérifiez que le scope existe avant de résoudre un service.

Les hooks synchrones de libération s’exécutent pendant l’événement de réponse. La valeur précédente est rétablie immédiatement sauf si un hook renvoie une Promise.
