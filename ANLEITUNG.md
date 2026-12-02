# Finanztracker (Firebase) – Einrichtung in 5 Schritten

Die App besteht aus zwei Teilen:
- **Firebase** (kostenloser Spark-Tarif): Login und Cloud-Datenbank (Firestore). Hier liegen die Daten.
- **GitHub Pages** (kostenlos): Hier liegt die App selbst (diese Dateien).

---

## Schritt 1 – Firebase-Projekt anlegen

1. **console.firebase.google.com** öffnen und mit deinem Google-Konto anmelden.
2. **Projekt erstellen**, Name z. B. `finanztracker`.
   Google Analytics brauchst du nicht und kannst es ausschalten.
3. Beim Tarif bleibt es beim kostenlosen **Spark**-Tarif. Es ist keine Zahlungsmethode nötig.

## Schritt 2 – Login einschalten

1. Links **Build → Authentication → Jetzt starten**.
2. Unter **Anmeldemethode** den Eintrag **E-Mail/Passwort** aktivieren und speichern.
3. Unter **Einstellungen → Autorisierte Domains** deine GitHub-Pages-Domain hinzufügen:
   `DEIN-GITHUB-NAME.github.io`

## Schritt 3 – Datenbank anlegen und absichern

1. Links **Build → Firestore Database → Datenbank erstellen**.
   - Falls nach der Edition gefragt wird: **Standard**
   - Speicherort: **europe-west3 (Frankfurt)**. Das lässt sich später nicht mehr ändern.
   - Modus: **Produktionsmodus**
2. Danach oben auf den Reiter **Regeln** klicken.
3. Alles dort löschen, den kompletten Inhalt der Datei **firestore.rules** einfügen
   und auf **Veröffentlichen** klicken.

Diese Regeln sorgen dafür, dass
- private Buchungen nur der Ersteller sieht,
- Haushaltsbuchungen nur die Mitglieder dieses Haushalts sehen,
- man einem Haushalt nur mit dem richtigen Einladungscode beitreten kann.

## Schritt 4 – App mit Firebase verbinden

1. Zahnrad oben links → **Projekteinstellungen → Allgemein**.
2. Unten bei „Meine Apps“ auf das **Web-Symbol `</>`** klicken, einen Namen eingeben
   (Firebase Hosting **nicht** anhaken) und auf **App registrieren** klicken.
3. Es erscheint ein Code-Block mit `const firebaseConfig = { apiKey: ..., ... }`.
4. Die Werte (apiKey, authDomain, projectId, storageBucket, messagingSenderId, appId)
   in die Datei **config.js** übertragen.

Diese Werte sind nicht geheim und dürfen öffentlich auf GitHub liegen. Die Regeln aus
Schritt 3 schützen die Daten.

## Schritt 5 – Auf GitHub Pages veröffentlichen

1. Auf GitHub ein neues Repository anlegen, z. B. `finanztracker`.
2. Alle Dateien aus diesem Ordner hochladen.
3. Im Repository: **Settings → Pages → Branch: main / (root) → Save**.
4. Nach 1–2 Minuten ist die App erreichbar unter
   `https://DEIN-GITHUB-NAME.github.io/finanztracker/`

---

## Auf dem Handy installieren

- **iPhone (Safari):** Seite öffnen → Teilen-Symbol → „Zum Home-Bildschirm“
- **Android (Chrome):** Seite öffnen → Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“

## So funktioniert die App

- Oben rechts wählst du den Bereich: **🔒 Privat** oder einen **🏠 Haushalt**.
- **+** fügt eine Einnahme oder Ausgabe hinzu. Beim Speichern wählst du, wohin sie gehört.
- Auf eine Buchung tippen, um sie zu bearbeiten oder zu löschen.
- **Zahnrad → Haushalt erstellen.** Danach den Einladungscode an Familie oder Partner schicken.
  Diese erstellen sich ein eigenes Konto und treten mit dem Code bei.
- Im Haushalt siehst du bei jeder Buchung, wer sie eingetragen hat.
- **CSV-Export** des angezeigten Monats, z. B. für Excel.

### Fixkosten & Gehalt (Daueraufträge)

- Auf der Startseite bei **Fixkosten & Gehalt → Verwalten** legst du wiederkehrende Beträge an,
  z. B. Gehalt (Einnahme am 1.), Miete, Versicherungen, Handyvertrag, Abos.
- Alternativ beim Anlegen einer Buchung den Haken **„Jeden Monat automatisch buchen“** setzen.
- Sobald der gewählte Tag erreicht ist, bucht die App den Betrag automatisch, und zwar beim
  nächsten Öffnen. Noch nicht fällige Beträge erscheinen grau als **geplant**, und oben steht
  eine **Prognose** für das Monatsende.
- Eine automatische Buchung kannst du für einen einzelnen Monat ändern oder löschen.
  Die anderen Monate bleiben davon unberührt.
- Mit **„Bis Monat“** endet ein Fixbetrag automatisch, z. B. bei einem gekündigten Vertrag.

### Sparziele

- Auf der Startseite bei **Sparziele → + Neues Ziel** legst du Name, Zielbetrag und optional ein Zieldatum fest.
  Mit Zieldatum rechnet die App aus, wie viel du pro Monat zurücklegen musst.
- Auf ein Ziel tippen, um Geld **einzuzahlen** oder zu **entnehmen**. Auf Wunsch wird das
  gleichzeitig als Ausgabe bzw. Einnahme „Sparen“ im aktuellen Monat gebucht.

### Jahresübersicht

- Oben zwischen **Monat** und **Jahr** umschalten.
- Das Diagramm zeigt Einnahmen und Ausgaben pro Monat. Tippe auf einen Monat für die genauen Zahlen.
- Darunter stehen die Ausgaben nach Kategorie fürs ganze Jahr und eine Tabelle aller Monate.
  Ein Tipp auf eine Zeile öffnet den Monat.

### Eigene Kategorien

- **Zahnrad → Eigene Kategorien:** Ausgabe- oder Einnahme-Kategorien hinzufügen oder löschen.
  Sie gelten für den gerade gewählten Bereich (privat oder Haushalt).

### Suche & Filter

- Oben auf die **Lupe** tippen. Suche nach Notiz, Kategorie, Person oder Betrag (z. B. „Edeka“ oder „12,99“).
- Filter für Zeitraum (Monat, Jahr, letzte 12 Monate, alles), Art und Kategorie. Die Summe der Treffer steht über der Liste.
- Ein Treffer lässt sich direkt antippen und bearbeiten.

### Offline-Modus

- Die App startet auch ohne Internet. Oben erscheint dann ein gelber Hinweis.
- Neue Buchungen werden auf dem Handy gespeichert und automatisch übertragen, sobald wieder Netz da ist.
- Haushalt erstellen, beitreten und löschen geht nur online.

### Dunkler Modus

- **Zahnrad → Darstellung:** Automatisch (folgt der Handy-Einstellung), Hell oder Dunkel.

**Wichtig nach Updates:** Wenn sich die Datei `firestore.rules` ändert, muss ihr Inhalt
erneut in der Firebase-Konsole unter Firestore → Regeln eingefügt und veröffentlicht werden.

## Gut zu wissen

- **Kostenloser Spark-Tarif:** pro Tag 50.000 Lesevorgänge und 20.000 Schreibvorgänge,
  1 GB Speicher. Für Familie und Freunde ist das mehr als genug. Projekte werden
  bei Nichtnutzung **nicht** pausiert.
- **Backups** sind im kostenlosen Tarif nicht enthalten. Nutze ab und zu den CSV-Export.
- **Passwort vergessen:** Firebase verschickt die E-Mail selbst. Sie landet manchmal im Spam-Ordner.
- **Updates an der App:** Nach Änderungen an den Dateien in `sw.js` die Versionsnummer
  (`finanztracker-v1` → `v2`) erhöhen, damit installierte Apps die neue Version laden.
