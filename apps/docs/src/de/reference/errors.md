# Fehler

Die Tabelle zeigt Beispiele für Entwicklungsdiagnosen. Die Meldung beginnt mit einem Code wie `InferDI [KEY_COLLISION]` und kann Vorgang, Schlüssel und Auflösungspfad enthalten. Produktion behält Fehler bei, die zur Ausführung gehören, etwa wenn ein Schlüssel fehlt. Führe den Graphen zur Diagnose von DI-Vertragsverletzungen in Entwicklung aus.

| Auslöser | Meldung |
|---|---|
| `.get(k)` mit unbekanntem Schlüssel | `Key "k" not found` |
| Auflösung auf freigegebenem Container | `Container is disposed (key: "k")` |
| Auflösung über freigegebenen Vorfahren | `Ancestor container is disposed (key: "k")` |
| `createScope()` nach Freigabe | `Cannot create scope from a disposed container` |
| Registrierung nach Freigabe | `Cannot register on a disposed container (key: "k")` |
| Doppelter Schlüssel bei der Registrierung | `Key "k" is already registered or supplied as a scope input` |
| Registrierung und Lazy-Begleiter verwenden denselben Schlüssel | `Registration key and lazy key both use "k"` |
| Konflikt mit einem lokal registrierten Schlüssel bei der geerbten Auflösung | `Inherited resolution conflicts with local key "k"` |
| Konflikt mit einer bereitgestellten Scope-Eingabe bei der geerbten Auflösung | `Inherited resolution conflicts with scope input "k"` |
| Scoped Auflösung aus dem Root bei  | `Scoped "k" cannot be resolved from the root container. Use createScope().` |
| Lebensdauerverletzung eines Singletons | `Singleton "x" cannot depend on scoped "y"...` |
| Synchroner Zyklus | `Circular dependency detected: a -> b -> a...` |
| Synchrone Freigabe asynchroner Ressource | `Sync [Symbol.dispose] called on a resource whose .dispose() returned a Promise...` |
| Synchrone Freigabe gecachter asynchroner Initialisierung | `Sync [Symbol.dispose] called on a container that cached a Promise from an async factory...` |
| Zu spätes Override | `Cannot override "k" because it has already been resolved...` |
| Override auf freigegebenem Container | `Cannot override on a disposed container (key: "k")` |

Bei der synchronen Freigabe beobachtet InferDI nach Möglichkeit Ablehnungen gecachter nativer Promises und nativer Promises, die eine bereits aufgerufene Freigabemethode zurückgibt. Benutzerdefinierte Thenables werden nicht gestartet.

Bei asynchroner Freigabe können eine fehlgeschlagene Abhängigkeit und ihre Verbraucher mit demselben `Error`-Objekt ablehnen. InferDI meldet dieses Objekt einmal. Separate Fehlerobjekte bleiben separate Ursachen im `AggregateError`, auch bei identischen Meldungen.

## Zyklen in asynchronen Factories

Die Entwicklungslaufzeit erkennt synchrone Zyklen in der Vorabauflösung und kann Wartezyklen melden, wenn die Übernahme einer Promise beobachtbar ist. Indirektes Warten in asynchronen Fortsetzungen kann unsichtbar bleiben, auch wenn eine Initialisierung nie abschließt. Brich den Zyklus, indem du gemeinsame Initialisierung in eine vorgelagerte Abhängigkeit verschiebst.

## Freigabefehler in Adaptern

Nach Erzeugung einer Antwort werden Freigabefehler nie an den Client weitergereicht. Sie gehen an `onDisposeError` oder den Standardempfänger des Adapters.

Setup-Fehler sind anders: Der ursprüngliche Fehler wird weitergereicht. Ein zusätzlicher Fehler bei der Freigabe während des Setup-Abbruchs wird separat gemeldet und nicht mit dem sichtbaren Fehler aggregiert.


Die Entwicklungslaufzeit prüft synchrone Zyklen und Lebensdauerverletzungen im selben Baum, auch bei gecachten kurzlebigen Werten. Löse deklarativ asynchrone Dienste mit `getAsync()` auf.

Der Resolver einer Factory mit Abhängigkeitstupel prüft Zugriffe anhand seiner eigenen Registrierung, auch nach `await`. Ein separat erfasster Container wird weiterhin als DI-Vorgang geprüft. Die Entwicklungslaufzeit kann unter Umständen nicht feststellen, welche asynchrone Initialisierung den Zugriff ausgelöst hat.
