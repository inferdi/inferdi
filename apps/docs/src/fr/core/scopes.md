# Scopes et libération

Un scope donne à une unité de travail son propre cache de services scoped. Il hérite des enregistrements et des entrées fournies par ses ancêtres. Chaque scope libère les ressources de son cache à sa propre frontière de cycle de vie.

```ts
const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerClass('db', Db, [])
  .registerClass('handler', RequestHandler, ['request', 'db'], 'scoped')

async function handle(request: Request) {
  await using scope = root.createScope({ request })
  return await scope.get('handler').run()
}
```

`db` est un singleton de la racine. La requête est une entrée de scope appartenant à l’application ; `handler` est créé par le scope de requête et lui appartient.

Résous les services `scoped` dans le scope enfant renvoyé par `createScope()`. Le runtime de développement signale une lecture à la racine avec `SCOPE_REQUIRED`. Un scope parent ou intermédiaire peut encore enregistrer une clé libre tant que ses descendants sont ouverts.

Le runtime de développement rejette les collisions avec des enregistrements existants ou des entrées de scope déjà fournies, y compris celles provoquées par un enregistrement tardif chez un ancêtre. Le runtime de production suppose que le graphe est valide.

## Entrées de scope

Les entrées de scope sont des valeurs externes disponibles seulement à son ouverture : requête, contexte d’authentification, locataire ou données de job. Déclare-les une fois, puis fournis le sous-ensemble nécessaire via `createScope(inputs)` :

```ts
const root = new Container()
  .declareScopeInputs<{request: RequestContext}>()
  .registerClass('service', RequestService, ['request'], 'scoped')

await using scope = root.createScope({request})
scope.get('service')
```

Le type du conteneur suit les entrées fournies et n’autorise la résolution des services dépendants que lorsqu’ils sont prêts. Voir [Entrées de scope](./scope-inputs) pour les profils nommés, l’affinement imbriqué, les fabriques avec `deps`, les types réutilisables et les règles de validation.

## Responsabilité des ressources

La responsabilité dépend du type d’enregistrement, pas seulement du code qui appelle le constructeur.

| Valeur | Responsable de la libération |
|---|---|
| Résultat singleton d’une fabrique ou classe | Conteneur propriétaire de l’enregistrement |
| Résultat scoped d’une fabrique ou classe | Scope qui le résout et le met en cache |
| Résultat transient d’une fabrique ou classe | Appelant ; InferDI ne le conserve pas pour le libérer |
| Valeur `registerValue` | Application |
| Valeur `.override()` | Application ou fixture de test |
| Entrée de scope | Code qui ouvre le scope |

Résous les services tant que le scope et tous ses ancêtres sont ouverts. Le développement signale les lectures dans une branche fermée, même en cache. Fermer un ancêtre ne ferme aucun descendant et n’annule aucune initialisation déjà lancée. Ferme chaque scope enfant à sa propre frontière de cycle de vie, si possible avant ses ancêtres.

## Gestion native des ressources

Le conteneur implémente les deux symboles de libération :

```ts
using syncScope = root.createScope()
await using asyncScope = root.createScope()
```

Utilise `await using` ou `await container.dispose()` dès qu’une ressource possédée peut être asynchrone.

La libération synchrone utilise `Symbol.dispose` et `.dispose()`. Les méthodes exclusivement asynchrones nécessitent une libération asynchrone.

## Protocole de libération

La libération asynchrone libère les instances possédées dans l’ordre inverse de leur création et recherche les méthodes dans cet ordre.

1. `Symbol.asyncDispose`
2. `Symbol.dispose`
3. `.dispose()`

Si plusieurs libérations échouent, InferDI rassemble les erreurs dans un `AggregateError`. Un échec n’empêche donc pas la fermeture des ressources suivantes.

La libération asynchrone observe toutes les initialisations en cache avant de les attendre. Une fois celles-ci terminées, les ressources sont libérées dans l’ordre inverse de leur première prise en charge. Une même ressource est libérée une seule fois, même avec plusieurs alias.

Déclenche la libération à la fin du cycle de vie du conteneur. `dispose()` rejette les appels depuis la partie synchrone de la création d’un service mis en cache ou d’un callback de libération. Le retour direct de la promesse de libération active est également rejeté. `[Symbol.dispose]()` lève une erreur pendant la création synchrone sur un conteneur ouvert. Un callback qui attend sa propre libération après une frontière asynchrone peut encore se bloquer.

La libération asynchrone est locale et idempotente. Les appels concurrents partagent la Promise en cours. Une ressource à libérer ne peut avoir qu’un propriétaire de cache. Chez ce propriétaire, les alias sont libérés une seule fois, dans l’ordre inverse de leur première création.
