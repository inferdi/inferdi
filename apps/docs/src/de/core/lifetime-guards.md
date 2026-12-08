# Lebensdauern

InferDI kennt drei Lebensdauern:

| Lebensdauer | Erzeugung | Cache | Freigabe durch Container |
|---|---|---|---|
| `singleton` | einmal je besitzendem Container | besitzender Container | ja |
| `scoped` | einmal je Kind-Scope | Kind-Scope | ja |
| `transient` | bei jeder Auflösung | keiner | nein |

Löse `scoped`-Dienste im Kind-Scope aus `createScope()` auf. Die Entwicklungslaufzeit meldet Zugriffe am Root mit `SCOPE_REQUIRED`. Eltern- und Zwischen-Scopes können freie Schlüssel registrieren, solange untergeordnete Scopes offen sind.

## Die Lebensdauerregel

Ein Singleton darf nicht direkt von einem `scoped`- oder `transient`-Service abhängen. Es wird einmal erzeugt und über alle Anfragen geteilt. Hält es den Kontext, Benutzer oder die Transaktion einer einzelnen Anfrage fest, gelangt dieser Zustand unbemerkt in andere Anfragen. InferDI verhindert diese Beziehung bereits im Typsystem.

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

Die Entwicklungslaufzeit prüft synchrone Zyklen und Lebensdauerverletzungen im selben Baum, auch bei gecachten kurzlebigen Werten. Löse deklarativ asynchrone Dienste mit `getAsync()` auf.

Deklarierte Scope-Eingaben zählen als scoped Abhängigkeiten. Registriere Verbraucher von Request-, Auth-, Mandanten- oder Jobdaten als `scoped` oder `transient`; einen Singleton-Verbraucher weist der Compiler zurück. Siehe [Scope-Eingaben](./scope-inputs).
