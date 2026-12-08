---
description: "Prüfe deinen InferDI-Graphen mit Entwicklungsdiagnosen und kontrolliere die Auswahl der Produktionslaufzeit im Build."
---

# Entwicklung und Produktion

Beide Laufzeiten von InferDI 7 bieten dieselbe Anwendungs-API und verhalten sich bei gültigen Graphen gleich. Verwende denselben Code für Services und Containeraufbau. Die Entwicklungslaufzeit benötigt mehr Zeit und Speicher, um DI-Operationen zu prüfen. Sie erkennt etwa, wenn du einen Schlüssel doppelt registrierst oder aus einem geschlossenen Scope liest. Die Produktionslaufzeit löst Abhängigkeiten auf, hält Instanzen im Cache und gibt Ressourcen mit geringerem Aufwand frei.

## Den Graphen in der Entwicklung prüfen

TypeScript prüft Schlüssel, Abhängigkeiten und Lebensdauern, die aus den Graphtypen hervorgehen. Führe Integrationstests mit der Entwicklungslaufzeit aus, um das Verhalten zur Laufzeit zu prüfen. Decke die eingesetzten Konfigurationszweige und Module, spätere Registrierungen und Servicezugriffe nach dem Start ab. Übergib für anfragegebundene Services die Scope-Eingaben und teste asynchrone Auflösung, verzögerte Zugriffe und Ressourcenfreigabe dort, wo deine Anwendung sie einsetzt. Die Entwicklungslaufzeit kann DI-Verstöße melden, die sie auf diesen Pfaden beobachtet. Beliebige asynchrone Fortsetzungen und indirektes Warten auf Promises können diese Beobachtung einschränken.

Das Beispiel durchläuft beide Zweige eines Modul-Callbacks. Jeder Durchlauf übergibt eine Anfrage-ID, löst einen asynchronen Report im Scope auf und prüft, ob der Scope den Report beim Schließen freigegeben hat. Das äußere `finally` schließt den Root-Container.

Speichere das Beispiel als `main.ts`.

<<< ../../../snippets/runtime/main.ts

Installiere in einem leeren Verzeichnis mit Node.js ab Version 16 und npm zunächst InferDI 7 und TypeScript ab Version 5.2. Kopiere die Dateien auf dieser Seite in das Verzeichnis, kompiliere sie und führe sie aus.

```bash
npm init -y
npm install '@inferdi/inferdi@^7'
npm install -D 'typescript@^5.2'
```

Speichere die zweite Datei als `collision.ts`. Nach der ersten Registrierung behält die alte Referenz `base` den Typ des leeren Graphen. Der zweite Aufruf lässt sich kompilieren. Sobald er denselben Schlüssel erneut registriert, meldet die Entwicklungslaufzeit `KEY_COLLISION`. Verwende im Anwendungscode den Rückgabewert jeder Registrierung und jedes `.use()`-Aufrufs.

<<< ../../../snippets/runtime/collision.ts

```bash
npx tsc --strict --target ES2022 --module Node16 --lib ES2022,DOM --outDir dist main.ts collision.ts
node --conditions=development dist/main.js
node --conditions=development dist/collision.js
```

Der erste Lauf gibt `Summary: req-1` und `Detailed report: req-2` aus. Der zweite schlägt mit `KEY_COLLISION` fehl. Wie du Implementierungen im Test ersetzt, steht in [Tests und Overrides](../core/testing).

## Die Produktionslaufzeit auswählen

Beim npm-Paket wählt `@inferdi/inferdi` die Entwicklungslaufzeit, wenn der Resolver die Exportbedingung `development` aktiviert. Für ESM und CommonJS ist Produktion der Standard. Bei einem direkten Node-Start aktivierst du die Bedingung per `--conditions=development` in der Befehlszeile oder in `NODE_OPTIONS`. `NODE_ENV` allein ändert die Exportbedingungen von Node nicht.

- **Wenn InferDI eine externe Abhängigkeit bleibt**, wählt der Loader beim Start die Laufzeit. In diesem Beispiel lässt TypeScript einen CommonJS-Paketimport in der Ausgabe stehen. Führe das Beispiel mit den Standardbedingungen von Node aus und prüfe den aufgelösten Pfad im Verzeichnis des Beispiels. Lass die Bedingung `development` im Startbefehl und in `NODE_OPTIONS` weg.
- **Wenn das Bundle InferDI enthält**, wählt der Bundler die Laufzeit beim Auflösen des Imports. Lass bei einem Produktionsbuild die Bedingung `development` weg. Für eine explizite Auswahl kannst du den Containerimport beim Produktionsbuild auf `@inferdi/inferdi/production` umleiten, etwa per Alias. Prüfe im Abhängigkeitsbericht des Bundlers, ob das Bundle den Produktionseinstieg enthält und den Entwicklungseinstieg auslässt. Node-Optionen beim Start betreffen nur Imports, die extern bleiben.

```bash
node -p "require.resolve('@inferdi/inferdi')"
node dist/main.js
```

In diesem CommonJS-Beispiel endet der Pfad auf `dist/production.cjs`. Der gültige Graph gibt in Produktion dieselben zwei Zeilen aus. Führe eine solche Funktionsprüfung auch mit dem Artefakt durch, das du bereitstellst.

Mit `@inferdi/inferdi/development` oder `@inferdi/inferdi/production` wählst du eine Laufzeit explizit. Bei JSR wählt der Root-Import Produktion, und beide Unterpfade stehen zur Verfügung, etwa `jsr:@inferdi/inferdi/development` in Deno. Beide Registries stellen `/testing` für Test-Overrides bereit. [Installation](./installation)
