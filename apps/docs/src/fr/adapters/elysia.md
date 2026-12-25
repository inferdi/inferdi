# Adaptateur Elysia

[`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) est un plugin Elysia `^1.4.20`. En mode scoped, il crée un scope de requête, l’expose dans le contexte Elysia, le laisse disponible pour les gestionnaires d’erreurs et le libère via `onAfterResponse`.

Pour Elysia `^2.0.0-rc.7`, utilise l’[adaptateur pour Elysia 2 (`@inferdi/elysia2`)](./elysia2).

## Installation

```bash
pnpm add @inferdi/inferdi @inferdi/elysia 'elysia@^1.4.20'
```

```ts
import { Elysia } from 'elysia'
import { Container } from '@inferdi/inferdi'
import { inferdiElysia } from '@inferdi/elysia'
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
  .registerValue('health', { check: () => ({ status: 'ok' }) })
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')

const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    createScope: (_root, { request }) => root.createScope({
      request: {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      }
    })
  }))
  .get('/users/:id', ({ di, params }) =>
    di.get('users').profile(params.id),
  )
```

Pour une clé de contexte personnalisée :

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    key: 'container',
    createScope: (_root, { request }) => root.createScope({
      request: {
        requestId: crypto.randomUUID(),
        userId: request.headers.get('x-user-id') ?? undefined
      }
    })
  }))
  .get('/users/:id', ({ container, params }) =>
    container.get('users').profile(params.id),
  )
```

Enregistre les routes après `.use(inferdiElysia(...))` dans la chaîne Elysia typée.

## Options

| Option | Valeur par défaut | Description |
|---|---|---|
| `container` | obligatoire | Conteneur racine. |
| `key` | `'di'` | Clé dans le contexte du framework. |
| `scopePerRequest` | `true` | Avec `false`, expose uniquement la racine. |
| `createScope` | `root.createScope()` | Création personnalisée du scope de requête. |
| `setupScope` | aucune | Après la création et avant la validation. |
| `setupValidatedScope` | aucune | Après la validation Elysia. |
| `disposeScope` | `scope.dispose()` | Libération personnalisée. |
| `autoDispose` | `true` | `false`, ou un prédicat renvoyant `false`, transfère la responsabilité à l’application. |
| `onDisposeError` | `console.error` | Destinataire des erreurs de libération. |

`InferdiElysiaOptions<typeof root>` utilise `di` par défaut. Pour une clé littérale personnalisée et un scope affiné, précise les deux types dans les options et passe-les à `inferdiElysia`.

## Mode racine seule

```ts
const app = new Elysia()
  .use(inferdiElysia({
    container: root,
    scopePerRequest: false,
  }))
  .get('/health', ({ di }) => di.get('health').check())
```

Ce mode expose la racine sans installer de hooks de cycle de vie des scopes de requête. Les options réservées au mode scoped sont refusées statiquement.

## Notes sur le cycle de vie

La libération dépend de `onAfterResponse`. Si Elysia n’atteint jamais ce hook, l’adaptateur ne peut pas libérer les ressources du scope de requête. Les données de suivi sont conservées par références faibles, mais la libération des ressources exige l’exécution du hook. En cas d’erreur de route ou de validation, `onError` relève l’erreur et `onAfterResponse` se charge de la libération. L’erreur prime sur `skipInferdiDispose`. L’option `autoDispose` reste prise en compte.

Utilise `setupScope` pour les valeurs nécessaires avant validation. Utilise `setupValidatedScope` pour celles issues du body, des paramètres de requête ou de route, des headers ou des cookies validés.

## Streaming

Elysia peut produire une `Response` en streaming avant que le flux soit entièrement consommé. Si les services scoped restent utilisés après le retour de la route, appelle `skipInferdiDispose(context)` et libère le scope toi-même.

```ts
import { skipInferdiDispose } from '@inferdi/elysia'

app.get('/events', (context) => {
  skipInferdiDispose(context)

  const scope = context.di
  const events = scope.get('events')

  return new Response(new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder()

      try {
        for await (const event of events.subscribe()) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        }
      } finally {
        await scope.dispose()
      }
    },
  }))
})
```

Si l’un des deux hooks de préparation échoue, l’adaptateur libère le scope avant le traitement de l’erreur par l’application, même en mode manuel. Chaque plugin voit son propre scope pendant la préparation validée, y compris si les clés coïncident. Une clé littérale garantit la présence du scope. Une clé dynamique la rend facultative. Évitez les clés réservées du contexte Elysia ainsi que `phase`, `error`, `__proto__`, `constructor` et `prototype`. Enregistrez le plugin avant un `onError` qui renvoie une réponse pour qu’il puisse observer les erreurs de route qui annulent le skip.

Utilisez TypeScript 5.4 ou ultérieur pour l’inférence native des routes Elysia.

Dans `createScope` et `setupScope`, les paramètres de route peuvent manquer et les valeurs par défaut du schéma peuvent déjà être présentes. Dans `setupValidatedScope`, affinez les types de `body`, `query`, `params` et `headers` à partir de `unknown`. Un schéma peut remplacer tout le champ. AOT peut ignorer les données inutilisées, y compris les cookies. Consultez `context.request.headers` pour les en-têtes bruts.

Avec `aot: false`, Elysia 1.4.20 et 1.4.32 peuvent exécuter `onAfterResponse` pendant l’attente dans un hook `onError` asynchrone. Le scope peut être fermé à la reprise. Utilisez AOT ou copiez les données nécessaires avant `await`.
