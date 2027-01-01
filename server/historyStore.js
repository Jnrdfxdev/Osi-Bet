import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

// Pick history in Firestore. Stored as JSON text: Firestore rejects nested arrays.
export async function createHistoryStore(serviceAccountJson) {
  const app = initializeApp({ credential: cert(JSON.parse(serviceAccountJson)) });
  const col = getFirestore(app).collection('analyses');
  const snap = await col.get(); // throws on bad credentials, so we never start with empty history
  return {
    entries: snap.docs.map(d => [d.id.replace('_', '|'), JSON.parse(d.get('json'))]),
    save: (key, value) => col.doc(key.replace('|', '_')).set({ json: JSON.stringify(value) }),
  };
}
