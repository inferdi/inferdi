---
description: "Prüfe TypeScript-Abhängigkeitsgraphen beim Kompilieren, finde Fehler in der Entwicklung und nutze eine kompakte Produktionslaufzeit."
---

# Warum InferDI?

Wähle InferDI, wenn TypeScript den Aufbau deiner Anwendung prüfen soll und du Instanzen über Anfragen, Jobs oder andere Lebenszyklen hinweg verwalten willst. Du beschreibst die Verdrahtung in gewöhnlichem TypeScript, prüfst sie mit detaillierten Entwicklungsdiagnosen und setzt denselben Aufbaucode mit einer kleineren Produktionslaufzeit ein.

## Den Abhängigkeitsgraphen im Editor prüfen {#die-gesamte-zusammensetzung-prufen}

Ein Container kann einen typisierten `AuditLog` zurückgeben und trotzdem wenig über dessen Aufbau wissen. InferDI übernimmt deklarierte Schlüssel, Servicetypen, Lebensdauern und Voraussetzungen für die Auflösung in den Containertyp. So prüft TypeScript die nächste Registrierung anhand des bisherigen Graphen.

```ts twoslash
// @errors: 2554
import { Container } from '@inferdi/inferdi'

class RequestContext {
  requestId = ''
}

class AuditLog {
  constructor(readonly context: RequestContext) {}
}

new Container()
  .registerClass('requestContext', RequestContext, [], 'scoped')
  .registerClass('auditLog', AuditLog, ['requestContext']) // [!code error]
```

Das Argument passt zum Konstruktor. Das Problem ist die Lebensdauer. `auditLog` ist standardmäßig ein Singleton und würde den Zustand einer Anfrage über weitere Anfragen hinweg festhalten. TypeScript markiert die Registrierung. Wenn das Audit-Log den Anfragekontext braucht, registriere es als `scoped`. Der Compiler erkennt auch fehlende oder doppelte Schlüssel, inkompatible Argumente und Zugriffe, die eine asynchrone Auflösung oder noch fehlende Scope-Eingaben erfordern. So fällt eine fehlerhafte Verdrahtung nach einem Refactoring bereits im Editor auf. [Typsicherheit](../core/type-safety)

## Eine API, ein Vertrag, zwei optimierte Laufzeiten

TypeScript prüft, was du im Graphen typisieren kannst. Andere Fakten stehen erst bei der Ausführung fest, etwa welcher Zweig einen Schlüssel registriert oder ob ein gespeicherter Scope noch offen ist. Teste den Aufbau und Lebenszyklus deiner Anwendung mit der Entwicklungslaufzeit. Liest ein Callback einen bereits gecachten Service aus einem Scope, dessen Eltern-Container geschlossen ist, meldet sie `CONTAINER_DISPOSED`. Je nach Fehler enthält die Diagnose die Operation, den Schlüssel und den Auflösungspfad.

Entwicklung und Produktion sind separate Implementierungen desselben Anwendungsvertrags. Bei gültigen Graphen verhalten sie sich bei Instanzwiederverwendung, Promise-Identität, Initialisierungsreihenfolge und Ressourcenverantwortung gleich. Der Loader wählt beim Auflösen des Paket-Einstiegspunkts eine Implementierung. Die Entwicklungslaufzeit verfolgt Auflösungspfade und prüft auch Cache-Treffer. Die Produktion enthält den Code für Auflösung und Freigabe und kommt ohne Diagnosebuchführung und Modusabfragen aus.

Prüfe denselben Graphen mit beiden Laufzeiten und kontrolliere das Build-Ergebnis. [Entwicklung und Produktion](./runtime-selection)

## Den Aufwand in Produktion gering halten {#eine-kleine-laufzeit-mit-klaren-aufgaben}

Findet `get()` den Schlüssel im lokalen Cache, liefert die Produktionslaufzeit den Wert nach einem `Map.get()` zurück. Registry-Suche und Konstruktoraufruf entfallen. Bei einem Cache-Miss folgt der Container den Registrierungen, löst die deklarierten Abhängigkeiten auf und speichert Instanzen gemäß ihrer Lebensdauer. Der Kern hat keine Laufzeitabhängigkeiten. Die Auflösung arbeitet ohne Metadatenreflexion und Proxys.

Der gebündelte Produktions-ESM-Einstieg von InferDI 7.0 misst **9.021 Byte minifiziert und 3.210 Byte mit gzip** (esbuild, Ziel Node 16).

[Performance](./performance) vergleicht beide Laufzeiten und erläutert den Umfang der Messungen.

## Den Container am Composition Root halten {#geschaftslogik-bleibt-gewohnlicher-typescript-code}

<span id="was-gegenuber-manueller-verdrahtung-hinzukommt"></span>

Manuelle Konstruktorinjektion eignet sich für einen kleinen Graphen. Abhängigkeiten bleiben sichtbar und TypeScript prüft jeden `new`-Aufruf. Mit dem Graphen wächst die Aufgabe, Wiederverwendung, Verfügbarkeit im Scope und Freigabe der Instanzen zu koordinieren. InferDI gibt der Verdrahtung einen Vertrag für den gesamten Graphen, während du weiterhin gewöhnliche Klassen und Funktionen schreibst.

Wähle im Composition Root die Implementierungen und führe ihre Abhängigkeiten auf. Deine Services erhalten gewöhnliche Argumente und bleiben unabhängig von Container-Imports, Dekoratoren und Service-Lookups. Ein Unit-Test kann den Service mit einer Testabhängigkeit erzeugen. Geänderte Registrierungen oder ein Frameworkwechsel betreffen die Verdrahtung und Integration. [Composition Root](./composition-root)

## Jeder Arbeitseinheit eine Lebensdauer geben {#explizite-scopes-und-ressourcenverantwortung}

Ein Request-Scope kann einen gemeinsamen Client erben und einen eigenen Anfragekontext bereitstellen. Die Graphtypen erfassen, wann dieser Kontext verfügbar ist. Deklariere einen asynchron initialisierten Client, damit auch die Klassen, die ihn benötigen, asynchron aufgelöst werden. Mit einer Lazy-Abhängigkeit verschiebst du die Auflösung bis zur Nutzung. Typisierte Module verteilen Registrierungen auf mehrere Dateien und prüfen die Anforderungen beim Zusammenführen.

Die Lebensdauer bestimmt bei gecachten Instanzen auch den Besitzer. Wenn du den Cache-Besitzer schließt, gibt er seine freigabefähigen Klassen- und Factory-Instanzen frei. Vorgegebene Werte und transiente Ergebnisse bleiben in der Verantwortung des Aufrufers. So ist klar, wo eine Instanz geteilt und wann sie freigegeben wird. [Scopes und Freigabe](../core/scopes) · [Asynchrone Abhängigkeiten](../core/async-dependencies) · [Lazy Injection](../core/lazy-injection) · [Module](../core/modules)

## Den vorhandenen Framework-Lebenszyklus nutzen

Die Adapter für Fastify, Hono, Koa, Express und Elysia stellen einen typisierten Container oder Request-Scope bereit und können eigene Scopes an der unterstützten Lebenszyklusgrenze des Frameworks freigeben. In React stellt ein Provider einen von der Anwendung verwalteten Container für typisierte Hooks bereit. Ein optionaler Managed Scope Provider übernimmt bei Bedarf die Verantwortung im Client. Routing und Rendering bleiben beim Framework. Dieselbe Verdrahtung kann einen HTTP-Einstieg oder einen Worker bedienen. [Framework-Adapter](../adapters/)

## Die Grenzen des DI-Vertrags kennen {#grenzen-der-garantien}

InferDI prüft deklarierte Abhängigkeiten, ihre Verfügbarkeit und beobachtbare Lebenszyklusoperationen. TypeScripts strukturelles Typsystem prüft die Kompatibilität der Form. Deine Anwendung bestimmt die fachliche Bedeutung der Werte, validiert Eingaben und legt Beginn und Ende der Arbeit fest. Entwicklungsdiagnosen verfolgen DI-Operationen so weit, wie sie sich bei beliebigem asynchronen Code zuverlässig beobachten lassen.

Baue einen Graphen und sieh, wo die Prüfungen greifen. [Schnellstart](./quick-start)
