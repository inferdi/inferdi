# Tests et substitutions

## Tester directement le service

Les services métier reçoivent des valeurs ordinaires : leurs tests unitaires n’ont donc pas besoin de conteneur.

```ts
type Logger = { info(message: string): void }
type Database = { findUser(id: string): { id: string } | undefined }

class UserRepo {
  constructor(readonly logger: Logger, readonly db: Database) {}

  find(id: string) {
    this.logger.info(`find ${id}`)
    return this.db.findUser(id)
  }
}

const messages: string[] = []
const repo = new UserRepo(
  { info: (message) => messages.push(message) },
  { findUser: (id) => ({ id }) }
)

expect(repo.find('42')).toEqual({ id: '42' })
expect(messages).toEqual(['find 42'])
```

Utilise un conteneur dans un test d’intégration lorsque le sujet du test est le graphe de l’application lui-même.

## Tester le graphe assemblé

Utilise `.override()` lorsqu’un test doit remplacer un enregistrement existant par un mock.

```ts
import { Container } from '@inferdi/inferdi/testing'

function buildContainer() {
  return new Container()
    .registerClass('logger', ConsoleLogger, [])
    .registerClass('db', PgDb, [])
    .registerClass('users', UserRepo, ['logger', 'db'])
}

const c = buildContainer()
  .override('logger', mockLogger)
  .override('db', mockDb)
```

La valeur de remplacement doit être assignable au type de service enregistré pour chaque clé possible. Si les services exigent des valeurs différentes, affine le type de la clé avant d’appeler `.override()`.

```ts
const app = new Container()
  .registerFactory('port', (): number => 80)
  .registerFactory('host', (): string => 'localhost')

function replace(key: 'port' | 'host') {
  if (key === 'port') return app.override(key, 8080)
  return app.override(key, 'test')
}
```

## Fournisseurs typés

`Container.Providers<C>` transforme le type d’un conteneur construit en fonctions de fourniture sans argument. Ce type aide les utilitaires de test à créer des mocks sans résoudre le graphe de production.

```ts
type TestProviders = Container.Providers<ReturnType<typeof buildContainer>>

const providers: TestProviders = {
  logger: () => mockLogger,
  db: () => mockDb,
  users: () => mockUsers
}
```

Ce type conserve tous les types de services enregistrés, y compris les compagnons différés gérés. Les clés uniquement déclarées via `declareScopeInputs()` sont exclues, car elles sont fournies par `createScope(inputs)`. Il n’enregistre aucun fournisseur et ne transfère aucune responsabilité : le test décide comment les appliquer et les libérer.

## Quand appliquer les substitutions

Applique les substitutions avant de résoudre le graphe :

```ts
const logger = c.get('logger')
c.override('logger', mockLogger) // LATE_OVERRIDE
```

Le développement refuse les substitutions de services en cours de création ou en cache. Il peut aussi les refuser si un consommateur en cache a déjà lu la dépendance, même si celle-ci est transient. Certaines lectures terminées ne laissent aucune trace permettant de bloquer la substitution. Construis un nouveau graphe ou scope si un test exige une autre dépendance.

## Responsabilité des ressources

Les valeurs de substitution restent externes au conteneur. Comme avec `registerValue`, elles ne rejoignent pas sa file de libération. La fixture de test gère leur nettoyage.

## Portée locale au scope

Une substitution ne modifie que le conteneur sur lequel elle est appelée :

```ts
const scope = root.createScope().override('db', mockDb)
```

La racine et les scopes frères restent inchangés. Les substitutions d’un parent sont visibles par la recherche habituelle dans les parents.


## Choix du runtime

Voir [Développement et production](../guide/runtime-selection) pour un exemple et les étapes de vérification du build.

Si l’application appelle `new Container()` en interne, lance Vitest avec `NODE_OPTIONS=--conditions=development`. Vérifie le constructeur de l’objet avant de préciser son type et de le modifier.

```ts
import { Container, type ModuleContainer, type Spec } from '@inferdi/inferdi'
import { Container as Testing } from '@inferdi/inferdi/testing'

type Config = { port: Spec<number> }
type Address = { address: Spec<string> }

const services = (c: ModuleContainer<Config>) =>
  c.registerFactory('address', (r) => `:${r.get('port')}`)

const fixture = new Testing()
  .registerFactory('port', () => 80)
  .use(services)
  .override('port', 81)
fixture.get('address') // ':81'

function buildApp() {
  return new Container().registerFactory('port', () => 80).use(services)
}

const app = buildApp()
if (app.constructor !== Testing) throw new Error('Run with --conditions=development')
const appFixture = app as Testing<Config & Address>
appFixture.override('port', 82)
appFixture.get('address') // ':82'
```
