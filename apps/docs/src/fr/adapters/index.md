# Adaptateurs de frameworks

Les adaptateurs InferDI relient les types exacts de conteneurs aux cycles de vie des frameworks. Les adaptateurs HTTP créent un scope de requête à l’emplacement natif du framework. L’adaptateur React fournit des contextes typés et peut gérer un scope enfant créé côté client.

Les adaptateurs gèrent le cycle de vie des scopes. Le cœur reste sans dépendances et n’ajoute ni décorateurs, ni recherche de contrôleurs, ni injection de paramètres de gestionnaires, ni découverte de routes.

## Paquets

| Paquet                                                                             | Framework  | Emplacement du scope | Racine seule |
|-------------------------------------------------------------------------------------|------------|----------------|----------------|
| [`@inferdi/fastify`](https://github.com/inferdi/inferdi/tree/main/packages/fastify) | Fastify v5 | `request.di`   | oui            |
| [`@inferdi/hono`](https://github.com/inferdi/inferdi/tree/main/packages/hono)       | Hono v4/v5    | `c.var.di`     | non             |
| [`@inferdi/koa`](https://github.com/inferdi/inferdi/tree/main/packages/koa)         | Koa v3     | `ctx.state.di` | non             |
| [`@inferdi/express`](https://github.com/inferdi/inferdi/tree/main/packages/express) | Express 5  | `req.di`       | non             |
| [`@inferdi/elysia`](https://github.com/inferdi/inferdi/tree/main/packages/elysia) | [Elysia 1](./elysia) `^1.4.20` | `context.di` | oui |
| `@inferdi/elysia2` | [Elysia 2](./elysia2) `^2.0.0-rc.7` | `context.di.scope` | oui |
| [`@inferdi/react`](https://github.com/inferdi/inferdi/tree/main/packages/react)     | React 19.2+   | Contexte React  | `Provider` externe |

React utilise le cycle de vie des composants. Son `Provider` externe ne libère jamais son conteneur ; son `ScopeProvider` géré crée l’enfant après le commit et le libère toujours. Voir l’[adaptateur React](./react).

## Contrat commun de cycle de vie

En mode scoped, une requête suit généralement quatre étapes.

1. **Crée** un scope à partir du conteneur racine (`createScope`, qui appelle `root.createScope()` par défaut). Elysia 2 le crée une fois les entrées validées.
2. **Initialiser :** exécuter éventuellement `setupScope`, qui peut être asynchrone, avant les gestionnaires. Hono, Koa et Express renseignent le champ du contexte avant `setupScope`. Les deux adaptateurs Elysia exposent le scope après `setupScope`. Elysia 1 exécute ce hook avant la validation et Elysia 2 après. Fastify renseigne `request.di` une fois la configuration terminée et le rend temporairement accessible aux hooks de nettoyage si elle échoue.
3. **Traite** la requête. Les routes utilisent le scope exposé. Les gestionnaires d’erreurs y ont accès lorsque le framework le leur fournit.
4. **Libérer :** appeler `disposeScope`, par défaut `scope.dispose()`, au point de fin sûr du framework, sauf transfert de responsabilité.

Le type par défaut correspond à `root.createScope()` sans entrée. Si les surcharges du conteneur sont ambiguës, précisez `createScope: root => root.createScope()` ou fournissez les entrées dans cette fonction. Dans les options nommées, `key` est obligatoire si son type exclut `di`. Encapsulez une fabrique surchargée dans un appel tel que `createScope: (root, ctx) => open(root, ctx)` avant de typer les options. L’annotation peut masquer les surcharges.

Si la configuration dépend des entrées fournies par la fabrique, rendez `createScope` obligatoire dans les options transmises. Une fabrique facultative autorise l’appel de `root.createScope()` sans ces entrées.

### Options communes

| Option | Valeur par défaut | Rôle |
|---|---|---|
| `container` | obligatoire | Racine ; jamais libérée automatiquement, sauf via l’option `disposeRootOnClose` de Fastify. |
| `createScope` | `root.createScope()` | Crée le scope et fournit les entrées déclarées de requête ; peut être asynchrone. |
| `setupScope` | aucun | Initialisation supplémentaire avant les gestionnaires ; peut être asynchrone. |
| `disposeScope` | `scope.dispose()` | Libération personnalisée synchrone ou asynchrone. |
| `autoDispose` | `true` | `false`, ou un prédicat renvoyant `false`, confie la libération à ton code. |
| `onDisposeError` | selon l’adaptateur | Fastify : `request.log.error` ; Koa : `ctx.app.emit('error')` ; autres : `console.error`. |
| `skipInferdiDispose(...)` | — | Transfère la responsabilité d’une requête pour le streaming ou le travail en arrière-plan. |

### Erreurs et responsabilité des ressources

- **Un échec de setup expose seulement l’erreur d’origine.** Le scope partiellement construit est libéré. Un échec supplémentaire de libération va à `onDisposeError` ou au destinataire par défaut, sans être agrégé à l’erreur du setup.
- **Une erreur de route observée annule l’omission.** `autoDispose` reste applicable. Express ne voit pas les erreurs de route déjà traitées. Dans les deux versions d’Elysia, un `onError` antérieur qui renvoie une réponse peut également empêcher l’adaptateur d’observer l’erreur. Dans ces cas, l’omission reste effective.
- **L’application peut prendre la responsabilité du scope après le transfert.** Avec `autoDispose: false`, un prédicat qui renvoie `false` ou un `skipInferdiDispose` effectif, l’application libère le scope à la fin de son propre traitement. L’adaptateur Elysia 2 libère un scope déjà créé s’il observe une annulation avant le transfert, même en mode manuel.
- **Les erreurs de libération après production de la réponse sont signalées puis absorbées.** Une erreur tardive ne peut pas altérer une réponse déjà envoyée.

## Différences à connaître

| Adaptateur | Différence |
|---|---|
| Fastify | Après l’envoi, la libération automatique exige que la chaîne atteigne le [hook `onResponse` d’InferDI](./fastify#response-hook-errors). Une interruption peut aussi bloquer la fermeture si la libération de la racine est activée. |
| Hono | Libération après `await next()` ; les utilitaires de streaming peuvent revenir plus tôt, d’où le besoin fréquent de `skipInferdiDispose`. |
| Koa | Attend `finish` ou `close` de la réponse Node ; les corps de flux ordinaires n’ont pas besoin de désactivation. |
| Express | Ne détecte pas les erreurs de route traitées en aval ; une requête échouée ignorée reste sous la responsabilité de l’application. |
| Elysia 1 | Dépend de `onAfterResponse` ; sans ce hook, l’adaptateur ne peut pas libérer les ressources du scope. |
| Elysia 2 | Utilise `defer` après le transfert. Certains flux encapsulés peuvent continuer après le nettoyage. Une déconnexion peut libérer le scope avant la reprise d’un générateur suspendu. Voir [flux et libération manuelle](./elysia2#streaming). |
