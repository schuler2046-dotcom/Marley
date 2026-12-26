# Marley

Welpen-Tracker (Schlaf, Futter, Pipi, Kacka) als Web-App für zwei Handys. Ohne Build-Schritt.

- Daten: Firestore im Projekt `kuechenvorrat`, unter `households/<Rudel-Code>/data/ev-JJJJ-MM`. Die bestehenden Regeln der Küchenvorrat-App reichen.
- Der Rudel-Code steht nur im Einladungslink, nie im Repo.
- Lokal testen: `python -m http.server 8765`, dann `http://localhost:8765/?test` (ohne Cloud).
- Tests: `node --test tests/core.test.js`
- Bei Änderungen die Cache-Version in `sw.js` hochzählen.
