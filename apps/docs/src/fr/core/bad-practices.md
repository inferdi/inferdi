# Pratiques à éviter

Conserve le conteneur renvoyé par chaque enregistrement et chaque appel à `.use()`. Une ancienne référence pointe vers le même objet à l’exécution, mais porte un type de graphe antérieur. Exécute la composition et la libération avec `@inferdi/inferdi/development` pour repérer les erreurs que le conteneur peut observer.

## Réutiliser une ancienne référence du builder {#stale-builder-references}

Chaque enregistrement modifie l’objet et le renvoie avec un type de graphe affiné. Ici, `base` conserve le type du graphe vide et l’enregistrement en double compile. Le runtime de développement lève `KEY_COLLISION` avant de modifier l’enregistrement.

```ts
import { Container } from '@inferdi/inferdi/development'

const base = new Container()
const app = base.registerValue('port', 8080)
base.registerValue('port', 8081) // [!code error]
```

## Pourquoi le compilateur l’autorise

TypeScript vérifie les clés à partir du type de graphe du récepteur. Le même doublon sur `app` provoquerait une erreur de type, puisque son type contient déjà `port`. Quand un objet mutable change, TypeScript ne peut pas mettre à jour le type de graphe des autres références. Le runtime de production suppose que le graphe est valide. Le résultat d’un enregistrement en double n’y est pas spécifié.

## Conserver la dernière référence renvoyée

```ts twoslash
import { Container } from '@inferdi/inferdi'

const app = new Container()
  .registerValue('port', 8080)
  .registerFactory('serverUrl', (c) => `http://localhost:${c.get('port')}`, ['port'])

app.get('serverUrl')
```

Utilise le résultat de chaque enregistrement et de chaque appel à `.use()`. Dans un module, enregistre les services via le `ModuleContainer` fourni et renvoie le résultat du dernier enregistrement. Chaque branche doit ajouter les mêmes clés de sortie. Voir [Modules](./modules).

Les scopes enfants existants voient à l’exécution les clés libres ajoutées à un ancêtre. Leur type continue de décrire le graphe à leur création, et `.has()` renvoie un booléen qui indique si la clé est enregistrée. Pour accéder à la nouvelle clé de façon typée, crée un scope depuis la référence affinée du parent.

## Ne pas utiliser `register*` pour remplacer un service

Choisis les implémentations pendant la composition et enregistre chaque clé une seule fois par branche. En développement, les doublons concernent les clés principales, les compagnons lazy et les entrées de scope déjà fournies. Cela inclut un enregistrement tardif chez un ancêtre si la clé est déjà occupée dans un descendant ouvert.

Pour les fixtures de test, importe `Container` depuis `@inferdi/inferdi/testing` et applique `.override()` avant de résoudre le graphe. Fournis un remplacement compatible avec le type du service, y compris son enveloppe lazy le cas échéant. Une entrée locale issue de `registerValue()` est déjà en cache. Fournis donc la valeur voulue lors de la construction de la fixture. Voir [Tests et substitutions](./testing).

## Prendre une valeur Promise pour un enregistrement asynchrone

Une Promise renvoyée par une fabrique enregistrée avec `registerFactory()` est la valeur d’un service synchrone. Un constructeur qui en dépend reçoit la Promise elle-même. Pour qu’InferDI attende l’initialisation avant de transmettre le résultat aux services qui en dépendent, utilise `registerAsyncFactory()` avec des dépendances explicites et résous avec `getAsync()`. Voir [Dépendances asynchrones](./async-dependencies).

## Service Locator dans la logique métier

Passer un conteneur à un service métier masque ses véritables dépendances et déplace les erreurs de clés manquantes au point d’appel. Passe plutôt le service nécessaire :

```ts
class UserController {
  constructor(
    private readonly container: AppContainer // [!code --]
    private readonly users: UserRepo // [!code ++]
  ) {}

  show(id: string) {
    return this.container.get('users').find(id) // [!code --]
    return this.users.find(id) // [!code ++]
  }
}
```

Déclare les dépendances dans les tuples des constructeurs ou des fabriques. Si la composition requiert une fabrique avec résolveur, utilise celui que reçoit le callback. Un conteneur capturé de l’extérieur peut résoudre un service dans le mauvais scope de requête et masque la dépendance au type du graphe.

## Scope de requête global

Un scope global mutable peut transmettre les valeurs d’une requête à une autre requête concurrente. Crée et ferme le scope à l’intérieur de la limite de requête :

```ts
let currentScope = root.createScope({ request }) // [!code warning]

async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code focus]
  try {
    const handler = await scope.getAsync('handler')
    return await handler.run()
  } finally {
    await scope.dispose()
  }
}
```

Si un flux ou une tâche de fond utilise des services du scope après le retour du gestionnaire, garde le scope ouvert jusqu’à la fin du travail. Suis le [cycle de vie de l’adaptateur](../adapters/) si l’application reprend la responsabilité du nettoyage.

## Effacer le type concret du conteneur

Une annotation comme `Container` efface l’état accumulé du graphe. Laisse inférer le retour du builder et dérive les alias à partir de celui-ci :

```ts
const buildContainer = (): Container => new Container() // [!code --]
const buildContainer = () => new Container() // [!code ++]
  .registerClass('users', UserRepo, [])

type AppContainer = ReturnType<typeof buildContainer>
```

Applique `ReturnType` à la fonction concrète qui construit le conteneur ou ouvre le scope. Pour un module nommé, `satisfies Module<Requirements, Provides>` vérifie l’interface publique et conserve les types inférés requis pour les substitutions de test. Voir [Modules](./modules).

## Perdre la responsabilité des ressources

Créer un scope sans chemin de libération correspondant laisse ses instances scoped allouées. Place la libération à la même limite de cycle de vie que la création :

```ts
async function handle(request: Request) {
  const scope = root.createScope({ request }) // [!code --]
  await using scope = root.createScope({ request }) // [!code ++]
  const handler = await scope.getAsync('handler')
  return await handler.run()
}
```

Si les services du scope peuvent s’initialiser ou se libérer de façon asynchrone, utilise `await using` ou `try/finally` avec `await scope.dispose()`. Le code qui a ouvert le scope lance la libération après la fin du travail. Une fabrique ou une méthode de libération qui attend la fermeture de son propre conteneur peut provoquer un interblocage.

À l’arrêt, ferme chaque scope enfant avant ses ancêtres. Après la fermeture du parent, chaque enfant reste responsable de ses ressources. Lancer une nouvelle résolution dans cette branche enfreint le contrat, même pour un service enfant déjà en cache. Une ressource à libérer issue d’une fabrique ou d’une classe ne peut appartenir qu’à un seul cache. Les valeurs, substitutions, entrées de scope et résultats transient appartiennent à l’appelant. Voir [Scopes et libération](./scopes).
