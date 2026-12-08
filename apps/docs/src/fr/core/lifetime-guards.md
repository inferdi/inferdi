# Durées de vie

InferDI propose trois durées de vie :

| Durée de vie | Création | Cache | Libération par le conteneur |
|---|---|---|---|
| `singleton` | une fois par conteneur propriétaire | conteneur propriétaire | oui |
| `scoped` | une fois par scope enfant | scope enfant | oui |
| `transient` | à chaque résolution | aucun | non |

Résous les services `scoped` dans le scope enfant renvoyé par `createScope()`. Le runtime de développement signale une lecture à la racine avec `SCOPE_REQUIRED`. Un scope parent ou intermédiaire peut encore enregistrer une clé libre tant que ses descendants sont ouverts.

## La règle de durée de vie

Un singleton ne peut pas dépendre directement d’un service `scoped` ou `transient`. Il est créé une fois puis partagé entre toutes les requêtes. S’il conserve le contexte, l’utilisateur ou la transaction d’une requête, cet état se retrouve silencieusement dans les autres. InferDI empêche cette relation dans le système de types.

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class RequestContext {
  readonly requestId = 'req-1'
}

class UserService {
  constructor(readonly request: RequestContext) {}
}

new Container()
  .registerClass('request', RequestContext, [], 'scoped')
  .registerClass('users', UserService, ['request'], 'singleton') // [!code error]
```

Le développement détecte les cycles synchrones et les violations de durée de vie dans un même arbre, y compris pour les services de courte durée en cache. Utilise `getAsync()` pour les services asynchrones déclaratifs.

Les entrées de scope déclarées comptent comme des dépendances scoped. Enregistre les consommateurs de requêtes, contextes d’authentification, locataires ou données de jobs en `scoped` ou `transient` ; le compilateur refuse un consommateur singleton. Voir [Entrées de scope](./scope-inputs).
