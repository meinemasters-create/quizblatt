// Prüft den Ablauf des Klassen-Duells gegen einen lokalen Blobs-Speicher. Start: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { BlobsServer } from '@netlify/blobs/server';
import { setEnvironmentContext } from '@netlify/blobs';
import { spielplan, werktagAb, aktuellerTag } from '../shared/duell.mjs';
import handler, { raeumeAuf } from '../netlify/functions/duell.mjs';

// Der lokale Speicher prüft bedingte Schreibzugriffe nicht atomar, der echte schon. Deshalb laufen sie hier nacheinander.
const echtesFetch = globalThis.fetch;
let schlange = Promise.resolve();
globalThis.fetch = (u, o) => {
  if (String(o?.method).toLowerCase() !== 'put') return echtesFetch(u, o);
  const p = schlange.then(() => echtesFetch(u, o)); schlange = p.catch(() => {}); return p;
};

let blobs, auth, dir;
before(async () => {
  dir = await mkdtemp(tmpdir() + '/duell-');
  blobs = new BlobsServer({ directory: dir, token: 't', logger: () => {} });
  const { port } = await blobs.start(), url = `http://localhost:${port}`;
  setEnvironmentContext({ siteID: 's', token: 't', edgeURL: url, uncachedEdgeURL: url });
  auth = createServer((q, r) => { const m = /^Bearer lehrer-(\w+)$/.exec(q.headers.authorization); r.statusCode = m ? 200 : 401; r.end(JSON.stringify(m ? { id: m[1] } : {})); });
  await new Promise(r => auth.listen(0, r));
  process.env.SUPABASE_URL = `http://localhost:${auth.address().port}`; process.env.VITE_SUPABASE_ANON_KEY = 'x';
});
after(async () => { await blobs.stop(); auth.close(); await rm(dir, { recursive: true, force: true }); });

const ruf = async (aktion, d = {}, token) => {
  const r = await handler(new Request('http://x/', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ aktion, ...d }) }));
  return { status: r.status, ...(await r.json()) };
};
const L = (a, d, wer = 'lehrer-anna') => ruf('lehrer.' + a, d, wer), S = (a, d) => ruf('schueler.' + a, d);
const qs = (n, p = 'F') => Array.from({ length: n }, (_, i) => ({ question: `${p}${i}`, options: ['ja', 'b', 'c', 'd'], correct: 0, explanation: 'weil' }));
const form = { subject: 'Bio', grade: '8', topic: '', names: ['8a', '8b'], sizes: [2, 2], n: 3, time: 0, manuell: true, qs: qs(15) };
const bei = (D, c, nick, sym = 0) => S('beitreten', { code: D.codes[c], nick, sym });
async function spiele(a, treffer) {
  const l = await S('spielen', a); assert.equal(l.status, 200);
  for (let i = l.i; i < l.fragen.length; i++) {
    const w = l.fragen[i].optionen.findIndex(o => (o === 'ja') === (i < treffer));
    assert.equal((await S('antwort', { ...a, d: l.d, i, wahl: w })).ok, i < treffer);
  }
}

test('ganze Runde mit Punkten, Joker, verdecktem Finale und neuer Runde', async () => {
  let D = await L('anlegen', form);
  assert.equal(D.status, 200); assert.match(D.codes[0], /^[A-Z]+-8A-\d{3}$/);
  const a = await bei(D, 0, 'Blauer Fuchs'), b = await bei(D, 0, 'Roter Bär'), c = await bei(D, 1, 'Wilder Hai');
  assert.equal(c.status, 200);
  const l = await S('spielen', a.ausweis);
  assert.ok(!JSON.stringify(l).includes('correct') && !JSON.stringify(l).includes('weil'), 'Lösung darf nicht mitgeschickt werden');
  await spiele(a.ausweis, 3); await spiele(b.ausweis, 1); await spiele(c.ausweis, 3);
  D = await L('holen', { id: D.id });
  assert.deepEqual(D.gesamt, [20 + 15, 30 + 8]); // 8a: Schnitt 20 + 100 %, 8b: Schnitt 30 + 50 % (7,5 gerundet)
  assert.deepEqual(D.joker, [1, 0]);
  assert.equal((await S('antwort', { ...a.ausweis, d: 0, i: 0, wahl: 0 })).status, 409);
  for (let t = 0; t < 4; t++) D = await L('naechsterTag', { id: D.id, von: t });
  assert.equal(D.tag, 4); const vorher = D.gesamt;
  const f = await S('spielen', a.ausweis); assert.equal(f.joker, 1);
  const j = await S('joker', { ...a.ausweis, d: 4 }); assert.equal(j.weg.length, 2); assert.equal(j.joker, 0);
  assert.ok(!j.weg.includes(f.fragen[0].optionen.indexOf('ja')));
  await spiele(a.ausweis, 3);
  D = await L('holen', { id: D.id }); assert.deepEqual(D.gesamt, vorher); assert.equal(D.tage[4].punkte, null);
  assert.equal((await S('ich', a.ausweis)).woche[4].punkte, null);
  D = await L('naechsterTag', { id: D.id, von: 4 }); assert.equal(D.gesamt[0], vorher[0] + 68);
  const neu = await L('neueRunde', { ...form, id: D.id, qs: qs(15, 'N') });
  assert.deepEqual(neu.gesamt, [0, 0]); assert.deepEqual(neu.codes, D.codes); assert.equal(neu.schueler.length, 3);
  assert.equal((await S('ich', a.ausweis)).heute.fertig, false);
  await spiele(a.ausweis, 2);
});

test('jede Klasse bleibt für sich: Plätze, Beitritt, Symbol, Entfernen', async () => {
  let D = await L('anlegen', form);
  const a = await bei(D, 0, 'Blauer Fuchs', 5);
  assert.ok(!JSON.stringify(await S('klasse', { code: D.codes[0] })).includes('8b'));
  assert.equal((await bei(D, 0, 'Blauer Fuchs')).code, 'vergeben');
  assert.equal((await bei(D, 0, 'Böser Name')).status, 400);
  await bei(D, 0, 'Roter Bär'); assert.equal((await bei(D, 0, 'Wilder Hai')).code, 'voll');
  await L('beitritt', { id: D.id, c: 1, offen: false }); assert.equal((await bei(D, 1, 'Wilder Hai')).code, 'voll');
  const z = sym => S('zurueck', { code: D.codes[0], slug: 'blauer-fuchs', sym });
  assert.equal((await z(5)).status, 200);
  assert.equal((await z(1)).status, 403); await z(2); assert.equal((await z(3)).status, 429); assert.equal((await z(5)).status, 429);
  await L('symbolWeg', { id: D.id, c: 0, slug: 'blauer-fuchs' }); assert.equal((await z(7)).status, 200); assert.equal((await z(5)).status, 403);
  assert.equal((await S('ich', { ...a.ausweis, c: 1 })).code, 'abgemeldet');
  assert.equal((await S('ich', { ...a.ausweis, token: 'falsch' })).code, 'abgemeldet');
  const alt = D.codes[0]; D = await L('neuerLink', { id: D.id, c: 0 });
  assert.equal((await S('klasse', { code: alt })).status, 404); assert.equal((await S('klasse', { code: D.codes[0].toLowerCase() })).status, 200);
  assert.equal((await S('ich', a.ausweis)).status, 200);
  await L('entfernen', { id: D.id, c: 0, slug: 'blauer-fuchs' }); assert.equal((await S('ich', a.ausweis)).code, 'abgemeldet');
});

test('fremde Lehrkräfte und Unangemeldete kommen nicht heran', async () => {
  const D = await L('anlegen', form);
  for (const a of ['holen', 'naechsterTag', 'neuerLink', 'loeschen', 'beitritt', 'symbolWeg', 'entfernen']) assert.equal((await L(a, { id: D.id, slug: 'x' }, 'lehrer-bob')).status, 404, a);
  assert.equal((await L('liste', {}, 'lehrer-bob')).duelle.length, 0);
  assert.equal((await L('liste', {}, null)).status, 401); assert.equal((await L('liste', {}, 'quatsch')).status, 401);
  assert.equal((await ruf('lehrer.constructor', {}, 'lehrer-anna')).status, 400);
});

test('Änderungen gelten ab dem nächsten Tag', async () => {
  let D = await L('anlegen', form); const a = await bei(D, 0, 'Blauer Fuchs'); await spiele(a.ausweis, 3);
  D = await L('aendern', { ...form, id: D.id, n: 4, time: 2, qs: qs(16, 'N') });
  assert.equal((await S('ich', a.ausweis)).heute.n, 3);
  await L('naechsterTag', { id: D.id, von: 0 }); assert.equal((await L('naechsterTag', { id: D.id, von: 0 })).tag, 1, 'doppeltes Tippen zählt einmal');
  const l = await S('spielen', a.ausweis); assert.equal(l.fragen.length, 4); assert.equal(l.fragen[0].frage, 'N0'); assert.ok(l.rest > 100000 && l.rest <= 120000);
  assert.equal((await L('anlegen', { ...form, qs: qs(2) })).status, 400);
});

test('Zeitlimit gilt auf dem Server', async t => {
  const D = await L('anlegen', { ...form, time: 1 }), a = await bei(D, 0, 'Blauer Fuchs'), l = await S('spielen', a.ausweis);
  await S('antwort', { ...a.ausweis, d: 0, i: 0, wahl: l.fragen[0].optionen.indexOf('ja') });
  const echt = Date.now; t.mock.method(Date, 'now', () => echt() + 65000);
  assert.equal((await S('antwort', { ...a.ausweis, d: 0, i: 1, wahl: 0 })).code, 'zu');
  const x = await S('ich', a.ausweis); assert.equal(x.heute.fertig, true); assert.deepEqual(x.woche[0], { richtig: 1, n: 3, punkte: 10 });
});

test('gleichzeitige Antworten zählen nur einmal', async () => {
  const D = await L('anlegen', form), a = await bei(D, 0, 'Blauer Fuchs'); await S('spielen', a.ausweis);
  const r = await Promise.all([0, 1, 2, 3].map(wahl => S('antwort', { ...a.ausweis, d: 0, i: 0, wahl })));
  assert.equal(r.filter(x => x.status === 200).length, 1);
});

test('Kalender: Werktage in Berliner Zeit', () => {
  assert.equal(werktagAb('2026-12-26'), '2026-12-28');
  assert.deepEqual(spielplan('2027-01-13'), ['2027-01-13', '2027-01-14', '2027-01-15', '2027-01-18', '2027-01-19', '2027-01-20']);
  const D = { termine: spielplan('2027-01-11') }, um = s => aktuellerTag(D, Date.parse(s));
  assert.equal(um('2027-01-10T22:59:00Z'), -1); assert.equal(um('2027-01-10T23:01:00Z'), 0);
  assert.equal(um('2027-01-17T12:00:00Z'), 4); assert.equal(um('2027-01-18T12:00:00Z'), 5);
});

test('Löschen und Aufräumen entfernen alle Daten', async () => {
  const D = await L('anlegen', form); const a = await bei(D, 0, 'Blauer Fuchs');
  await L('loeschen', { id: D.id }); assert.equal((await S('ich', a.ausweis)).code, 'abgemeldet'); assert.equal((await S('klasse', { code: D.codes[0] })).status, 404);
  assert.equal(await raeumeAuf(), 0); assert.ok(await raeumeAuf(Date.now() + 366 * 864e5) > 0); assert.equal((await L('liste')).duelle.length, 0);
});
