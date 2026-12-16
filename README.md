# Motiv – Kompositions-Kamera

Eine private Kamera-App für das iPhone, die im Browser läuft (PWA). Sie hilft dir beim Bildaufbau: Ein gelber Rahmen zeigt den besten Ausschnitt, Hinweise sagen dir, wohin du die Kamera bewegen sollst, und eine Punktzahl von 0 bis 100 bewertet die Komposition. Dazu gibt es Posen-Vorlagen, eigene Film-Looks, einen Editor, Rahmen mit Datumsstempel und eine Galerie.

**Alles bleibt auf deinem Gerät.** Die Fotos liegen in der Datenbank des Browsers (IndexedDB). Die App sendet nichts ins Internet, es gibt keine Analyse und kein Tracking. Die Bilderkennung (MediaPipe) und die Szenen-Erkennung laufen komplett auf dem iPhone, Modelle und Programmcode sind in der App enthalten.

---

## Auf dem iPhone installieren

Du brauchst einen kostenlosen GitHub-Account. Einen Mac oder Programme brauchst du nicht.

### 1. Code auf GitHub bringen

1. Melde dich auf <https://github.com> an oder registriere dich.
2. Klicke oben rechts auf **+** und dann auf **New repository**.
3. Gib als Namen `motiv` ein, wähle **Public** und klicke auf **Create repository**.
   (GitHub Pages ist mit einem kostenlosen Account nur für öffentliche Repositories verfügbar. Deine Fotos landen trotzdem nie dort, öffentlich ist nur der Programmcode.)
4. Lade den Code hoch. Dafür gibt es zwei Wege:
   - **Am einfachsten:** Sag Claude den Namen des Repositorys (z. B. `deinname/motiv`). Claude überträgt den Code dann für dich.
   - **Selbst hochladen:** Klicke im leeren Repository auf **uploading an existing file** und ziehe den *Inhalt* des Projektordners hinein. Klicke dann auf **Commit changes**. Wichtig: Der Ordner `.github` muss mit hochgeladen werden. Er ist auf dem Computer manchmal versteckt.

### 2. GitHub Pages einschalten

1. Öffne im Repository **Settings** und dann links **Pages**.
2. Wähle unter **Build and deployment → Source** die Option **GitHub Actions**.
3. Öffne oben den Reiter **Actions**. Dort läuft „Auf GitHub Pages veröffentlichen“. Warte, bis ein grüner Haken erscheint (ca. 1–2 Minuten).
   Falls der Lauf schon vor Schritt 2 gestartet und fehlgeschlagen ist: Klicke den Lauf an und dann auf **Re-run all jobs**.
4. Die Adresse deiner App steht danach unter **Settings → Pages**, etwa:
   `https://deinname.github.io/motiv/`

### 3. Auf dem iPhone öffnen

1. Öffne die Adresse in **Safari**. Andere Browser können Web-Apps auf dem iPhone nicht installieren.
2. Tippe unten auf **Teilen** (das Quadrat mit dem Pfeil nach oben).
3. Scrolle nach unten und tippe auf **Zum Home-Bildschirm**, dann auf **Hinzufügen**.
4. Starte Motiv über das neue Symbol auf dem Home-Bildschirm.
5. Tippe auf **Kamera starten** und erlaube den Kamerazugriff.
6. Für die Wasserwaage: Tippe oben rechts auf **⋯** und dann unter „Wasserwaage“ auf **Bewegungssensor erlauben**. Bestätige die Abfrage.

Beim ersten Start lädt die App einmal etwa 52 MB (Bilderkennung, Szenen-Modell und Schriften). Danach funktioniert sie auch **offline**.

**Updates:** Wenn sich der Code auf GitHub ändert, baut GitHub die App automatisch neu. Auf dem iPhone kommt die neue Version beim nächsten oder übernächsten Öffnen an.

> **Tipp:** Wenn Safari die Kamera blockiert, öffne **Einstellungen → Apps → Safari → Kamera** und stelle „Fragen“ oder „Erlauben“ ein.

---

## Was die App kann

| Bereich | Funktionen |
|---|---|
| **Kamera** | Formate 3:4, 1:1, 4:5, 9:16, 16:9 · Raster (Drittel, Goldener Schnitt, Mittelkreuz, Diagonalen, Horizont) · Zoom per Tasten und Zwei-Finger-Geste · Objektivwahl · Front- und Rückkamera · Selbstauslöser 3/10 s · Display-Blitz · Film-Look live · Modus „Volle Auflösung“ über die iOS-Kamera |
| **Komposition** | Gelber Vorschlagsrahmen · Erkennung von Person, Gesicht und Objekt, sonst Auffälligkeitskarte · Horizont aus dem Bild und Wasserwaage · Live-Hinweise · Punktzahl 0–100 · Einrast-Animation, Ton und optional Auto-Auslöser · Motiv antippen, um es zu verfolgen · eigenen Rahmen ziehen · Vorschlag für einen besseren Ausschnitt nach der Aufnahme |
| **Entdecken ✦** | Startet automatisch beim Öffnen (abschaltbar in den Einstellungen) · sucht in der ganzen Szene nach lohnenden Motiven, auch kleinen, weit entfernten (Tiere, Menschen, Boote …), dazu Details großer Objekte und auffällige Farbflächen/Strukturen · schlägt einen schön komponierten Ausschnitt vor, der Name steht direkt am Rahmen (grüner Punkt = passt) · ruhige Statuszeile unter dem Sucher sagt, wohin du das Handy bewegen sollst · **Zoom startet erst, wenn du mittig zielst**, dann schnell und automatisch · Rahmen am Griff vergrößern/verkleinern oder verschieben, danach kurzer Countdown 2…1 · Licht-Kommentar (z. B. goldenes Licht, Gegenlicht, blaue Stunde) · mehrere Vorschläge durchblättern · die KI prüft laufend nach, wo das Motiv ist |
| **Szenen ◆** | Ein eigenes, lokales Modell erkennt, was du fotografierst – z. B. Glasfassade, Hochhaus, Treppe, Brücke, Street-Art, Strand, Berge, Wald, Sonnenuntergang, Essen, Küche (rund 50 Szenen) · Name oben links im Sucher · passender Foto-Tipp in der Statuszeile · beim Entdecken benennt es Details („Tür“, „Muster“ statt „Rotes Detail“) und schlägt die Szene selbst als Ausschnitt vor · abschaltbar in den Einstellungen |
| **Posen** | 35 Vorlagen (Einzelperson, Paar, Gruppe, Sitzen, Stehen, Urlaub) · halbtransparente Figur · Übereinstimmung in Prozent · eigene Pose aus einem Referenzfoto |
| **Film-Looks** | 8 eigene Looks (Sommerkorn, Pfirsich, Dachboden, Kohle, Nachtfahrt, Sofort, Silber, Klar) mit Kurven, Split-Toning, Korn, Halation, Vignette und Weichzeichnung · Import von `.cube`-LUTs · Vorschaukacheln mit deinem eigenen Foto · Intensitätsregler |
| **Editor** | Belichtung, Kontrast, Lichter, Tiefen, Wärme, Tönung, Sättigung, Korn, Vignette, Schärfe · Zuschneiden und Begradigen · nicht-destruktiv · Vorher/Nachher durch Gedrückthalten |
| **Rahmen** | Galerie-Weiß, Papierabzug, Sofortbild, ohne · Bildunterschrift in Handschrift oder Schreibmaschine · oranger Datumsstempel im Retro-Stil · Ort und Metazeile |
| **Export** | JPG in voller Auflösung · Story im Format 9:16 · Teilen über das iOS-Teilen-Menü („Bild sichern“ legt es in die Fotos-App) |
| **Abzüge** | Ansicht „Tisch“ (Abzüge liegen verstreut) oder Raster · Favoriten · erneut bearbeiten · duplizieren · löschen · Speicheranzeige |

### Grenzen von Safari

- ISO, Verschlusszeit und RAW sind im Browser nicht einstellbar. Helligkeit und Kontrast passt du im Editor an.
- Im Live-Modus liefert Safari meist bis zu 4032 × 3024 Pixel, oft weniger. Die tatsächliche Auflösung siehst du klein im Sucher. Für die volle Sensorauflösung nimm „Volle Auflösung“. Damit öffnet sich die iOS-Kamera, und das Foto kommt danach in den Editor.
- Ob ein Wechsel zwischen den Objektiven (0,5×/1×/3×) möglich ist, hängt vom iPhone und der iOS-Version ab. Andernfalls zoomt die App digital.

---

## Für Entwickler

```bash
npm install
npm run dev        # Entwicklungsserver (auf dem iPhone nur mit HTTPS nutzbar)
npm test           # 76 Unit-Tests (Vitest)
npm run build      # Produktions-Build nach dist/
npm run e2e        # Playwright-Test mit Fake-Kamera, Screenshots in e2e/out/
npm run e2e:explore # Test für „Entdecken“ mit schwenkbarer Testkamera
npm run e2e:scene  # Szenen-Erkennung mit Beispielfotos (OpenCV-Beispielbilder)
```

`npm run e2e` braucht Playwright mit Chromium und `ffmpeg`, um aus `e2e/fixtures/pose.jpg` ein Kamera-Video zu erzeugen.

### Aufbau

```
src/
  camera/       getUserMedia, Objektive, Zoom, Aufnahme
  composition/  Bewertung (scoring.ts, Gewichte einstellbar), Szene, Hinweise, Tracking
  vision/       MediaPipe im Web Worker, Auffälligkeitskarte, Horizont-Erkennung
  film/         WebGL2-Renderer, Looks, Kurven, .cube-Parser
  print/        Rahmen-Layout, Datumsstempel, Story-Export
  poses/        Posen-Bibliothek (Knochenwinkel) und Abgleich
  store/        Einstellungen (localStorage) und IndexedDB
  ui/           Kamera, Editor, Abzüge, Einstellungen
public/models/  MediaPipe-Modelle und Szenen-Modell (lokal, kein CDN)
scripts/        kopiert die MediaPipe-WASM-Dateien, erzeugt die Icons, bereitet das Szenen-Modell vor
```

Die Gewichte der Kompositionsregeln stehen in `src/composition/scoring.ts` (`DEFAULT_WEIGHTS`) und lassen sich in der App unter **⋯ → Einstellungen** anpassen.

Die Bilderkennung nutzt [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe) (Apache 2.0). Die Szenen-Erkennung nutzt den Bildteil von MobileCLIP-S0 (Apple, Lizenz in `public/models/scene_s0.LICENSE.txt`, ONNX-Fassung von Xenova/mobileclip_s0) – Gewichte für die App auf 8 Bit verkleinert – und läuft mit [ONNX Runtime Web](https://onnxruntime.ai) (MIT). Die Szenen-Namen und Tipps sind eigene Texte (`src/composition/scenes.json`); nach Änderungen die Text-Vektoren neu berechnen: `python scripts/scene-embeddings.py <ordner-mit-mobileclip_s0>`. Schriften: Instrument Serif, Caveat und Special Elite (SIL Open Font License), lokal eingebunden über Fontsource.
