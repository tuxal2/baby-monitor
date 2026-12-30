# Home Assistant

Die Integration meldet Geräusche und Ausfälle des Babyphones und zeigt ein Livebild.
Das Baby-Handy erkennt die Geräusche selbst, die Elternseite muss dafür nicht offen sein.
Benötigt Home Assistant 2024.12 oder neuer.

## Einrichten

1. **Token:** Auf dem Server steht es als `HA_TOKEN` in `baby-monitor.env`
   (Vorlage: `deploy/baby-monitor.env.example`). Nach Änderungen den Dienst neu starten.
2. **Integration installieren:** In HACS dieses Repository als benutzerdefiniertes Repository
   (Typ „Integration“) hinzufügen und „Baby Monitor“ herunterladen. Ohne HACS den Ordner
   `custom_components/baby_monitor` nach `config/custom_components/` kopieren.
   Danach Home Assistant neu starten.
3. **Einstellungen → Geräte & Dienste → Integration hinzufügen → Baby Monitor.** Als Adresse
   am besten die lokale des Servers eintragen (`http://<server>:9095`). Die URL über den Proxy
   (`https://…`) geht auch, solange dessen Access List die IP-Adresse von Home Assistant ohne
   Passwort durchlässt.
4. **Push:** Unter Einstellungen → Automationen → Blueprints importieren:
   `https://github.com/tuxal2/baby-monitor/blob/main/blueprints/automation/baby_monitor/push.yaml`
   Auf dem iPhone in der Home-Assistant-App kritische Mitteilungen erlauben.

## Baby-Handy

Adresse: `/s/NAME?camera=ondemand`

Damit ist die Kamera aus, bis jemand das Livebild in Home Assistant öffnet. Beim Start geht sie
kurz an, damit das Handy die Erlaubnis abfragen kann. Ohne den Zusatz läuft sie dauerhaft.
Für die normale Elternseite steht mit `camera=ondemand` nur Ton zur Verfügung.

Zum Beenden **„Stop Streaming“** antippen. Wird die Seite einfach geschlossen oder das Handy
gesperrt, gilt das als Ausfall und löst einen Alarm aus.

## Entitäten

| Entität | Bedeutung |
|---|---|
| Geräusch | an, solange es laut ist (und 10 s danach) |
| Überwachung | an, solange das Baby-Handy zuhört |
| Status | aktiv, wartet, beendet, automatisch abgeschaltet, Verbindung verloren, Server nicht erreichbar |
| Pegel | lautester Wert seit der letzten Meldung, zum Einstellen der Empfindlichkeit |
| Livebild | Video und Ton |

Empfindlichkeit und Mindestdauer stehen unter „Konfigurieren“ bei der Integration. Alarm gibt es,
wenn der Pegel über `100 − Empfindlichkeit` liegt.

## Netzwerk

Das Livebild läuft direkt zwischen Baby-Handy und dem Gerät mit dem Dashboard. Server und Home
Assistant vermitteln nur den Aufbau, `Network=host` ist nicht nötig. Im selben Netz funktioniert
das ohne Weiteres, unterwegs je nach Mobilfunknetz eventuell nur über VPN.

## Änderungen des Originals übernehmen

```bash
deploy/build.sh --upstream && git push
```
