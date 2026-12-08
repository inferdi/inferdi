# Erreurs

Voici des exemples de diagnostics en développement. Le message commence par un code comme `InferDI [KEY_COLLISION]` et peut indiquer l’opération, la clé et le chemin de résolution. La production conserve les erreurs nécessaires à l’exécution, par exemple une clé introuvable. Exécute le graphe en développement pour diagnostiquer les violations du contrat DI.

| Déclencheur | Forme du message |
|---|---|
| `.get(k)` avec une clé absente | `Key "k" not found` |
| Résolution sur un conteneur libéré | `Container is disposed (key: "k")` |
| Résolution via un ancêtre libéré | `Ancestor container is disposed (key: "k")` |
| `createScope()` après libération | `Cannot create scope from a disposed container` |
| Enregistrement après libération | `Cannot register on a disposed container (key: "k")` |
| Clé enregistrée en double | `Key "k" is already registered or supplied as a scope input` |
| Le service et son accès différé partagent une clé | `Registration key and lazy key both use "k"` |
| Une résolution héritée entre en conflit avec un enregistrement local | `Inherited resolution conflicts with local key "k"` |
| Une résolution héritée entre en conflit avec une entrée du scope | `Inherited resolution conflicts with scope input "k"` |
| Résolution scoped depuis la racine avec  | `Scoped "k" cannot be resolved from the root container. Use createScope().` |
| Violation de durée de vie d’un singleton | `Singleton "x" cannot depend on scoped "y"...` |
| Cycle synchrone | `Circular dependency detected: a -> b -> a...` |
| Libération synchrone d’une ressource asynchrone | `Sync [Symbol.dispose] called on a resource whose .dispose() returned a Promise...` |
| Libération synchrone d’une initialisation asynchrone en cache | `Sync [Symbol.dispose] called on a container that cached a Promise from an async factory...` |
| Substitution trop tardive | `Cannot override "k" because it has already been resolved...` |
| Substitution sur un conteneur libéré | `Cannot override on a disposed container (key: "k")` |

Pendant la libération synchrone, InferDI observe si possible le rejet des promesses natives en cache et de celles renvoyées par un appel de libération déjà effectué. Les objets thenable personnalisés ne sont pas démarrés.

Pendant la libération asynchrone, une dépendance échouée et ses consommateurs peuvent rejeter avec le même objet `Error`. InferDI ne le signale qu’une fois. Des objets distincts restent des causes distinctes dans `AggregateError`, même avec le même message.

## Cycles de fabriques asynchrones

Le développement détecte les cycles synchrones lors de la résolution préalable et peut signaler les cycles d’attente établis par une adoption de Promise observable. Les attentes indirectes dans des continuations asynchrones peuvent lui échapper même si l’initialisation reste bloquée. Extrais l’initialisation commune vers une dépendance résolue plus tôt.

## Erreurs de libération des adaptateurs

Les erreurs de libération survenant après production de la réponse ne sont jamais exposées au client. Elles vont à `onDisposeError` ou au destinataire par défaut de l’adaptateur.

Les échecs de setup sont différents : l’erreur d’origine est exposée, tandis qu’une erreur supplémentaire de libération est signalée séparément, sans être agrégée à l’erreur exposée.


Le développement détecte les cycles synchrones et les violations de durée de vie dans un même arbre, y compris pour les services de courte durée en cache. Utilise `getAsync()` pour les services asynchrones déclaratifs.

Le résolveur d’une fabrique munie d’un tuple vérifie les lectures d’après son propre enregistrement, y compris après `await`. Une lecture via un conteneur capturé séparément reste vérifiable en tant qu’opération DI. Le développement ne peut pas toujours identifier l’initialisation asynchrone qui l’a demandée.
