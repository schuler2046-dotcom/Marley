// Datenschicht: sofort aus dem Gerätespeicher anzeigen, im Hintergrund mit Firestore abgleichen.
// Cloud-Schema: households/{rudelCode}/data/ev-JJJJ-MM  ->  { e: { <id>: "<Ereignis als JSON>" } }
// Jedes Ereignis ist ein eigenes Feld (merge), so überschreiben sich zwei Handys nie gegenseitig.
import { monthKey, sortEvents } from './core.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const read = (k, f) => { try { return JSON.parse(localStorage.getItem(k)) ?? f; } catch { return f; } };

export function createStore(code, onChange, onStatus) {
  const local = !code || !window.FIREBASE_CONFIG?.apiKey;
  const cacheKey = `marley-cache-${code || 'lokal'}`, queueKey = `marley-queue-${code || 'lokal'}`;
  const events = new Map(Object.entries(read(cacheKey, {})));
  let queue = read(queueKey, []);   // Schreibvorgänge, bevor Firebase geladen war
  let fs = null, db = null;

  const save = () => localStorage.setItem(cacheKey, JSON.stringify(Object.fromEntries(events)));
  const list = () => sortEvents([...events.values()]);

  function send(w) {
    // Nicht abwarten: offline erfüllt sich das Promise erst bei Verbindung.
    fs.setDoc(fs.doc(db, 'households', code, 'data', w.doc), { e: { [w.id]: w.json } }, { merge: true })
      .catch(err => onStatus('error', err.code || err.message));
  }

  function write(docId, ev) {
    const w = { doc: docId, id: ev.id, json: JSON.stringify(ev) };
    if (local) return;
    if (fs) send(w);
    else { queue.push(w); localStorage.setItem(queueKey, JSON.stringify(queue)); }
  }

  function put(ev) {
    const old = events.get(ev.id);
    events.set(ev.id, ev);
    save();
    // Zeit in einen anderen Monat verschoben: alten Eintrag als gelöscht markieren.
    if (old && monthKey(old.t) !== monthKey(ev.t)) write(monthKey(old.t), { ...old, del: true });
    write(monthKey(ev.t), ev);
    onChange();
  }

  async function connect() {
    if (local) return onStatus('local');
    onStatus('connecting');
    try {
      const [{ initializeApp }, store, auth] = await Promise.all(
        ['firebase-app.js', 'firebase-firestore.js', 'firebase-auth.js'].map(f => import(SDK + f)));
      const app = initializeApp(window.FIREBASE_CONFIG);
      const database = store.initializeFirestore(app, {
        localCache: store.persistentLocalCache({ tabManager: store.persistentMultipleTabManager() })
      });
      const a = auth.getAuth(app);
      await a.authStateReady();
      if (!a.currentUser) await auth.signInAnonymously(a);
      fs = store; db = database;
      queue.forEach(send);
      queue = []; localStorage.removeItem(queueKey);
      fs.onSnapshot(fs.collection(db, 'households', code, 'data'), { includeMetadataChanges: true }, snap => {
        // Pro Ereignis gewinnt der Monat, in dem es nicht gelöscht ist (Verschieben über Monatsgrenze).
        const seen = new Map();
        snap.forEach(d => {
          for (const json of Object.values(d.data().e || {})) {
            try {
              const ev = JSON.parse(json);
              if (!seen.has(ev.id) || !ev.del) seen.set(ev.id, ev);
            } catch { /* defekten Eintrag überspringen */ }
          }
        });
        for (const [id, ev] of seen) events.set(id, ev);
        save();
        onStatus(snap.metadata.fromCache ? 'offline' : snap.metadata.hasPendingWrites ? 'pending' : 'ok');
        onChange();
      }, err => onStatus('error', err.code || err.message));
    } catch (err) {
      console.error(err);
      onStatus('offline');
      addEventListener('online', connect, { once: true });
    }
  }

  return { list, put, connect, get: id => events.get(id) };
}
