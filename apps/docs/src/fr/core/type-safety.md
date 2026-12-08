# Sûreté des types

InferDI représente le graphe de dépendances déclaré dans le type du conteneur. Chaque enregistrement ajoute une clé, un type de service, une durée de vie, un état synchrone ou asynchrone et d’éventuelles exigences d’entrées de scope. Les appels suivants sont vérifiés contre cet état accumulé.

## Signatures des constructeurs

`registerClass` vérifie les clés de dépendances contre les paramètres du constructeur, selon leur position et leur compatibilité structurelle.

```ts twoslash
import { Container } from '@inferdi/inferdi'

class Logger {
  info(message: string) {}
}

class Database {
  findUser(id: string) {
    return { id }
  }
}

class UserRepo {
  constructor(
    private readonly logger: Logger,
    private readonly database: Database
  ) {}
}

const container = new Container()
  .registerClass('logger', Logger, [])
  .registerClass('database', Database, [])
  .registerClass('users', UserRepo, ['logger', 'database'])

const users = container.get('users')
//    ^?
```

Les deux dépendances ont des structures publiques différentes. Les permuter produit donc bien l’erreur montrée ici :

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

class Logger {
  info(message: string) {}
}

class Database {
  findUser(id: string) {
    return { id }
  }
}

class UserRepo {
  constructor(logger: Logger, database: Database) {}
}

new Container()
  .registerClass('logger', Logger, [])
  .registerClass('database', Database, [])
  .registerClass('users', UserRepo, ['database', 'logger']) // [!code error]
```

TypeScript utilise un typage structurel. Deux classes vides, ou dotées des mêmes membres publics, sont assignables entre elles : le compilateur ne peut pas vérifier leur ordre sémantique. Donne aux contrats des structures distinctes. Si deux valeurs de même forme doivent rester différentes, marque leurs types comme expliqué dans [Clés symboles](./symbol-keys#same-value-shape).

## Unicité des clés

Chaque enregistrement renvoie un conteneur dont le type de graphe est enrichi. Réenregistrer une clé existante est une erreur :

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

new Container()
  .registerValue('dsn', 'postgres://localhost/app')
  .registerValue('dsn', 'sqlite://memory') // [!code error]
```

Utilise `.override()` lorsqu’un test remplace volontairement un service. Conserve le conteneur renvoyé après chaque enregistrement ; une ancienne référence ne connaît pas les ajouts suivants. La page [Pratiques à éviter](./bad-practices#stale-builder-references) montre ce qui peut se passer.

Le contrôle des collisions tient compte des clés connues et des clés qu’un appel antérieur a pu enregistrer. Après un enregistrement avec `'dsn' | 'replica'`, les deux noms sont réservés. La résolution typée et les dépendances utilisent uniquement les clés connues. Cette règle vaut aussi pour `string`, `symbol` et les motifs de littéraux de gabarit.

TypeScript peut considérer que deux motifs de littéraux de gabarit se recoupent même si leurs préfixes diffèrent. Une clé de type `` `plugin:${string}` `` peut donc bloquer une inscription ultérieure de type `` `other:${string}` ``.

Le runtime de développement rejette les collisions avec des enregistrements existants ou des entrées de scope déjà fournies, y compris celles provoquées par un enregistrement tardif chez un ancêtre. Le runtime de production suppose que le graphe est valide.

## Clés dynamiques {#dynamic-keys}

Avant de résoudre une clé obtenue à l’exécution, compare-la aux clés déclarées dans le graphe.

```ts twoslash
import { Container } from '@inferdi/inferdi'

const container = new Container()
  .registerValue('answer', 42)
  .registerAsyncFactory('name', async () => 'InferDI', [])

declare const key: string | symbol

if (key === 'answer' || key === 'name') {
  await container.getAsync(key)
}
```

`.has()` renvoie un booléen indiquant si la clé est enregistrée à l’exécution. Un scope enfant avec contrôles peut voir un enregistrement ajouté plus tard au parent, même si son graphe statique ignore cette clé.

## Durée de vie dans les types

Chaque entrée conserve sa durée de vie. Un singleton ne peut pas capturer une dépendance scoped ou transient :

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

## Disponibilité et état asynchrone

Les entrées de scope et les dépendances asynchrones déclaratives déterminent aussi les clés disponibles et leur résolution par `.get()` ou `.getAsync()` :

```ts twoslash
// @errors: 2345
import { Container } from '@inferdi/inferdi'

type RequestContext = { requestId: string }

class Database {
  query() {}
}

class Handler {
  constructor(request: RequestContext, database: Database) {}
}

const root = new Container()
  .declareScopeInputs<{ request: RequestContext }>()
  .registerAsyncFactory('database', async () => new Database(), [])
  .registerClass('handler', Handler, ['request', 'database'], 'scoped')

root.getAsync('handler') // [!code error]

const scope = root.createScope({ request: { requestId: 'req-1' } })
scope.get('handler') // [!code error]

const handler = await scope.getAsync('handler')
//    ^?
```

Il manque `request` à la racine. Même lorsqu’il est prêt, `handler` reste asynchrone puisqu’il dépend de `database`. Voir [Entrées de scope](./scope-inputs) et [Dépendances asynchrones](./async-dependencies).

