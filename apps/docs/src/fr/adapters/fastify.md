# Adaptateur Fastify

[`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) est un plugin Fastify v5. En mode scoped, il expose la racine via `app.di`, crée un scope dans `onRequest`, le rend accessible par `request.di` et enregistre un hook de libération dans `onResponse`.

## Installation

```bash
pnpm add @inferdi/inferdi @inferdi/fastify fastify@^5
```

```ts
import Fastify, { type FastifyRequest } from 'fastify'
import { Container } from '@inferdi/inferdi'
import { inferdiFastify } from '@inferdi/fastify'
```

## Scope de requête

Expose tes types concrets de conteneur par augmentation de module :

```ts
type RequestContext = {
  requestId: string
  ip: string
}

class Users {
  constructor(readonly request: RequestContext) {}

  profile(id: string) {
    return { id, requestId: this.request.requestId }
  }
}

const root = new Container()
  .registerValue('health', { check: () => ({ status: 'ok' }) })
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('users', Users, ['request'], 'scoped')
const app = Fastify()

type RootContainer = typeof root
const openRequestScope = (request: FastifyRequest) => root.createScope({
  request: {
    requestId: request.id,
    ip: request.ip
  }
})
type RequestContainer = ReturnType<typeof openRequestScope>

declare module 'fastify' {
  interface FastifyInstance {
    di: RootContainer
  }

  interface FastifyRequest {
    di: RequestContainer
  }
}

await app.register(inferdiFastify, {
  container: root,
  createScope: (_root: RootContainer, request: FastifyRequest) => openRequestScope(request),
  disposeRootOnClose: true
})

app.get('/users/:id', async (request) => {
  const { id } = request.params as { id: string }
  return request.di.get('users').profile(id)
})
```

`app.register` de Fastify n’infère pas assez profondément les génériques du plugin pour les hooks en ligne. Annote leurs paramètres lorsque tu as besoin des types concrets de scope.

## Options

| Option | Valeur par défaut | Description |
|---|---|---|
| `container` | obligatoire | Conteneur racine exposé via `app.di`. |
| `scopePerRequest` | `true` | Avec `false`, expose uniquement la racine. |
| `createScope` | `root.createScope()` | Création personnalisée du scope de requête. Peut être asynchrone. |
| `setupScope` | aucune | Après la création et avant l’exposition ; peut être asynchrone. |
| `disposeScope` | `scope.dispose()` | Libération personnalisée. Synchrone ou asynchrone. |
| `autoDispose` | `true` | `false`, ou un prédicat renvoyant `false`, transfère la responsabilité à l’application. |
| `disposeRootOnClose` | `false` | Libère la racine lors de `fastify.close()`. |
| `onDisposeError` | `request.log.error` | Destinataire des erreurs de libération. |

## Mode racine seule

Utilise ce mode lorsque les gestionnaires n’ont besoin que de singletons :

```ts
await app.register(inferdiFastify, {
  container: root,
  scopePerRequest: false,
})

app.get('/health', async function () {
  return this.di.get('health').check()
})
```

Ce mode n’installe ni décoration de requête ni hooks de cycle de vie des requêtes.

## Notes sur le cycle de vie

- `request.di` n’est exposé qu’après la réussite du setup.
- Un échec du setup libère le scope partiellement construit et ne propage que l’erreur d’origine.
- Les hooks de libération voient `request.di` pendant leur exécution.
- Si l’adaptateur détecte une erreur de requête, il ignore `skipInferdiDispose`. La règle `autoDispose` reste applicable.
- Si le client se déconnecte avant la fin de la réponse, l’événement `close` de la réponse native déclenche la libération. Si la préparation est encore en cours, l’adaptateur libère le scope à la fin de celle-ci sans le transmettre à la route.
- Les erreurs de libération de la racine remontent via `fastify.close()` uniquement si `disposeRootOnClose` est activé.

Si la connexion est déjà fermée au démarrage du plugin, aucun scope ne sera créé. Avec `disposeRootOnClose: true`, la fermeture attend la création, la préparation et la libération automatique, y compris le traitement des erreurs. Terminez les tâches utilisant les scopes manuels avant de fermer le conteneur racine.

### Comment éviter qu’une erreur dans `onResponse` bloque la libération {#response-hook-errors}

Les hooks `onResponse` partagés ou hérités qui précèdent le plugin doivent poursuivre la chaîne. Une exception, une promesse rejetée ou `done(error)` peuvent empêcher la libération. Avec `disposeRootOnClose: true`, `app.close()` peut alors attendre indéfiniment. Ni la fermeture de la connexion après l’envoi ni `await reply` ne garantissent que les hooks sont terminés.

Traitez les erreurs dans chaque hook, y compris les échecs de journalisation. Laissez les hooks asynchrones se terminer normalement. Dans un hook avec callback, appelez `done()` une seule fois sans erreur. Évitez de mélanger les deux styles. Si Fastify saute le hook de libération, `onDisposeError` ne reçoit pas l’erreur du hook précédent.

### Libération manuelle

Pour une requête qui aboutit, appelez `skipInferdiDispose(request)` avant d’envoyer la réponse. Une déconnexion après le transfert respecte ce choix. Avec `autoDispose: false`, l’application prend en charge chaque scope dès sa mise à disposition. Un prédicat ne transfère cette responsabilité que s’il s’exécute et renvoie `false`.

Prévoyez une libération indépendante des hooks suivants, même en cas d’erreur ou de déconnexion. Après la dernière utilisation, exécutez `await scope.dispose()` une seule fois dans `finally`. Si le travail peut se poursuivre après l’arrêt du serveur, gardez `disposeRootOnClose: false` et libérez la racine après tous les scopes enfants.
