# Adaptateur Hono

[`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono) est un middleware Hono v4. Il crée un scope par invocation, l’expose dans les variables de contexte Hono et le libère une fois le traitement de la route terminé.

## Installation

```bash
pnpm add @inferdi/inferdi @inferdi/hono hono@^4
```

```ts
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { Container } from '@inferdi/inferdi'
import { inferdiHono, type InferdiHonoScopeEnv } from '@inferdi/hono'
```

## Scope de requête

```ts
type RequestContext = {
  requestId: string
  userId?: string | undefined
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
const openRequestScope = (requestId: string, userId?: string) =>
  root.createScope({ request: { requestId, userId } })
type RequestScope = ReturnType<typeof openRequestScope>
type AppEnv = InferdiHonoScopeEnv<RequestScope>

const app = new Hono<AppEnv>()

app.use('*', inferdiHono({
  container: root,
  createScope: (_root, c) => openRequestScope(
    randomUUID(),
    c.req.header('x-user-id')
  )
}))

app.get('/users/:id', async (c) => {
  return c.json(await c.var.di.get('users').profile(c.req.param('id')))
})
```

`c.get('di')` est équivalent à `c.var.di`.

## Clé personnalisée

Utilise `requestScope` si un middleware amont utilise déjà `di`. Les deux valeurs gardent leur propre type dans le handler.

```ts
type AppEnv =
  & {Variables: {di: string}}
  & InferdiHonoScopeEnv<RequestScope, 'requestScope'>

const app = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.set('di', 'upstream')
    await next()
  })
  .use(inferdiHono({
    container: root,
    key: 'requestScope',
    createScope: (_root, c) => openRequestScope(
      randomUUID(),
      c.req.header('x-user-id')
    )
  }))
  .get('/users/:id', async (c) => c.json({
    source: c.var.di.toUpperCase(),
    user: await c.var.requestScope.get('users').profile(c.req.param('id'))
  }))
```

L’adaptateur vérifie la clé choisie avant de créer le scope puis avant de l’exposer. Il accepte `undefined` ou une valeur munie d’une méthode `dispose()` appelable. Toute autre valeur reste en place et déclenche une erreur qui indique la clé. Si la fabrique a déjà créé un scope, l’adaptateur le libère comme pour un échec d’exposition avant de signaler le conflit. Pour cette libération, utilise l’argument `scope` de `disposeScope`. Le contexte contient toujours la valeur définie en amont.

L’adaptateur n’augmente pas globalement `ContextVariableMap` de Hono : l’absence du middleware reste donc visible pour TypeScript.

## Options

| Option | Valeur par défaut | Description |
|---|---|---|
| `container` | obligatoire | Conteneur racine, jamais libéré par ce middleware. |
| `key` | `'di'` | Clé dans le contexte du framework. |
| `createScope` | `root.createScope()` | Création personnalisée du scope de requête. |
| `setupScope` | aucune | Après la création, avant les gestionnaires suivants. |
| `disposeScope` | `scope.dispose()` | Libération personnalisée. |
| `autoDispose` | `true` | `false`, ou un prédicat renvoyant `false`, transfère la responsabilité à l’application. |
| `onDisposeError` | `console.error` | Destinataire des erreurs de libération. |

`InferdiHonoOptions<typeof root>` utilise par défaut le type `Env` de Hono et la clé `di`. Dans `createScope`, le contexte expose encore les variables amont. Dans `setupScope`, `c.var[key]` contient le nouveau scope. Choisis une autre clé si l’environnement Hono amont déclare un type incompatible.

## Streaming

Les utilitaires de streaming Hono peuvent renvoyer une `Response` avant la fin du callback de flux. Appelle `skipInferdiDispose(c)` et libère le scope dans le cycle de vie du flux.

```ts
import { stream } from 'hono/streaming'
import { skipInferdiDispose } from '@inferdi/hono'

app.get('/events', (c) => {
  skipInferdiDispose(c)

  const scope = c.var.di
  const events = scope.get('events')

  return stream(c, async (s) => {
    try {
      for await (const event of events.subscribe()) {
        await s.write(`data: ${JSON.stringify(event)}\n\n`)
      }
    } finally {
      await scope.dispose()
    }
  })
})
```

Une erreur de route observée annule le skip. `autoDispose` reste applicable. Un skip couvre toutes les instances du middleware InferDI sur le même contexte Hono. Libère chaque scope conservé à la fin de ton propre traitement.

Une clé littérale unique garantit la présence du scope. Avec une clé dynamique, vérifiez sa présence. Sous Node.js 16.9 ou ultérieur, l’hôte doit fournir les API Fetch. Si vous utilisez `@hono/node-server`, respectez aussi les exigences Node.js de ce paquet.
