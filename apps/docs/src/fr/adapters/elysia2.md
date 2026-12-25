# Adaptateur pour Elysia 2

`@inferdi/elysia2` relie InferDI à Elysia `^2.0.0-rc.7`. Il crée un scope après validation des entrées, l’expose sous `di.scope` et le libère via le hook `defer` d’Elysia. Pour Elysia `^1.4.20`, utilise l’[adaptateur pour Elysia 1 (`@inferdi/elysia`)](./elysia).

## Installation

L’adaptateur requiert InferDI `^7.0.0`, la dépendance pair `elysia@^2.0.0-rc.7` et TypeScript 5.7 ou ultérieur. La version minimale de Node.js est 22.18. Pour un serveur HTTP sous Node, utilise l’adaptateur testé `@elysia/node@2.0.0-rc.2`. Le plugin a également été testé avec Bun 1.4.5. Vérifié avec RC.7, RC.9–RC.13.

```bash
pnpm add @inferdi/inferdi@^7.0.2 @inferdi/elysia2@^7.0.2 elysia@^2.0.0-rc.7
# Pour un serveur HTTP sous Node
pnpm add @elysia/node@2.0.0-rc.2
```

## Scope de requête

Enregistre les routes après `.use(inferdiElysia(...))`. Dans cet exemple, la route valide l’en-tête `x-user-id` et le corps JSON avant que le plugin crée le scope de requête et exécute `setupScope`. Si la validation rejette la requête, les deux fonctions sont ignorées.

<<< ../../../snippets/elysia2.ts#request-scope

`createScope(parent, context)` fournit l’entrée déclarée à partir de l’en-tête de la requête. Les fonctions de création et d’initialisation reçoivent le contexte de requête général d’Elysia. Les types du schéma de la route, dont celui de `body.quantity`, sont inférés dans le gestionnaire. Son `di.scope` est l’instance exacte renvoyée par `createScope`, avec le service préparé dans `setupScope`. Le hook distinct `setupValidatedScope` appartient à l’adaptateur pour Elysia 1.

Le plugin intervient après validation. Un schéma peut remplacer un champ entier. Affinez les types de `body`, `query`, `params` et `headers` à partir de `unknown` dans les hooks. Les gestionnaires de route conservent les types déduits du schéma.

## Mode racine et clés personnalisées

Avec `scopePerRequest: false`, `di.scope` contient le conteneur racine exact passé au plugin. L’application en est propriétaire et le libère à l’arrêt. Dans ce mode, le plugin n’installe aucun hook de cycle de vie de la requête et les options réservées aux scopes de requête sont indisponibles.

<<< ../../../snippets/elysia2.ts#root-only

Définis `key: 'appDI'` pour utiliser `appDI.scope` dans les deux modes. Cet exemple reprend le conteneur racine ci-dessus.

<<< ../../../snippets/elysia2.ts#custom-key

Un littéral de chaîne unique donne une propriété obligatoire. Une union finie de littéraux expose une propriété facultative par clé possible. Vérifie que cette propriété existe avant de lire `.scope`. L’API typée rejette le type large `string`, les types littéraux de gabarit ouverts, les symboles et les noms réservés. Ces derniers comprennent des champs natifs comme `body`, `defer` et `contentType`, les champs de nettoyage `phase` et `error`, des noms internes comme `_arf`, les clés du prototype et les noms commençant par `~`.

## Options

| Option | Par défaut | Rôle |
| --- | --- | --- |
| `container` | Obligatoire | Conteneur racine appartenant à l’application. |
| `key` | `'di'` | Propriété de contexte qui contient `.scope`. |
| `scopePerRequest` | `true` | Passe à `false` pour activer le mode racine. |
| `createScope` | `root.createScope()` | Crée le scope de requête après validation. |
| `setupScope` | Aucun | Initialise le nouveau scope avant l’exécution des gestionnaires. |
| `disposeScope` | `scope.dispose()` | Libère le scope de requête. |
| `autoDispose` | `true` | Booléen ou prédicat de nettoyage. Une valeur ou un résultat `false` confie la libération à l’application après le transfert. |
| `onDisposeError` | `console.error` | Traite les échecs du nettoyage. |

`createScope(parent, context)`, `setupScope(scope, context)`, `disposeScope(scope, context)`, le prédicat `autoDispose(context)` et `onDisposeError(error, context)` peuvent s’exécuter de façon synchrone ou renvoyer une Promise. Les trois derniers reçoivent un contexte de nettoyage contenant `request`, `phase` (`'setup'`, `'error'` ou `'afterResponse'`), l’erreur d’origine ou le motif d’annulation s’il est disponible, et la propriété de cette instance du plugin sous la clé configurée.

Si le prédicat échoue, l’adaptateur signale l’erreur et tente de libérer le scope. Les échecs du nettoyage sont transmis à `onDisposeError` ou, en l’absence de gestionnaire configuré, à `console.error`. Si le gestionnaire échoue également, `console.error` consigne les deux erreurs. L’erreur d’origine de la requête et la réponse sont préservées.

## Cycle de vie et responsabilité de la libération

L’adaptateur utilise `defer` pour libérer le scope de requête. Si l’initialisation échoue ou si l’adaptateur observe une annulation avant le transfert, il libère le scope déjà créé, même en mode manuel. Après le transfert, `autoDispose` et `skipInferdiDispose(context)` régissent la libération. Le marqueur d’omission s’applique à toutes les instances de cet adaptateur au sein du même appel Elysia.

Une erreur observée par le `onError` de l’adaptateur annule l’omission, tandis qu’`autoDispose` reste applicable. Un `onError` antérieur peut renvoyer une réponse avant que l’adaptateur observe l’erreur. Dans ce cas, l’omission reste effective.

## Flux et libération manuelle {#streaming}

Avec rc.7, `defer` attend la fin normale des générateurs, des événements envoyés par le serveur (SSE) et des `ReadableStream` renvoyés directement. Il peut s’exécuter plus tôt pour `Response(stream)`, `bytes()` et les flux ajoutés par `mapResponse`. Si le client se déconnecte, le nettoyage peut aussi précéder la reprise d’un générateur suspendu sur un `await`. Prends en charge la libération du scope si un traitement qui l’utilise peut se poursuivre après le nettoyage d’Elysia. Le comportement d’un flux encapsulé dans une réponse est décrit dans [Elysia #2065](https://github.com/elysiajs/elysia/issues/2065).

Cet exemple construit la réponse avant d’appeler `skipInferdiDispose(context)`. La même opération libère le scope à la fin du flux, en cas d’erreur de lecture ou d’annulation du lecteur, et à la réception du signal d’annulation de la requête. La source de l’exemple est synchrone. Avec une source asynchrone, arrête-la et attends la fin des opérations déjà lancées avant de libérer le scope, quelle que soit la cause de l’arrêt.

<<< ../../../snippets/elysia2-stream.ts#manual-stream
