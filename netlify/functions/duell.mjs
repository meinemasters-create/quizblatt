import { getStore } from '@netlify/blobs';
import { randomBytes, randomInt, createHash, timingSafeEqual } from 'node:crypto';
import {
  TAGE, FINALE, MIN_FRAGEN, MAX_FRAGEN, MAX_MINUTEN, JOKER_AB, SYMBOLE, WOERTER,
  istSpitzname, normCode, heuteBerlin, spielplan, aktuellerTag, frageGueltig,
} from '../../shared/duell.mjs';

// ─── Speicher ────────────────────────────────────────────────────────────────
// Netlify Blobs, Region Frankfurt. Schlüssel:
//   duell/{id}                    Einstellungen, Fragenplan, Klassencodes
//   code/{CODE}                   Klassencode → { id, c }
//   schueler/{id}/{c}/{spitzname} ein Eintrag pro Schüler mit Antworten der laufenden Runde
//   lehrer/{userId}/{id}          Verzeichnis der Duelle einer Lehrkraft
const store = () => getStore({ name: 'klassen-duell', consistency: 'strong', region: 'eu-central-1' });

class Fehler extends Error { constructor(status, text, code) { super(text); this.status = status; this.code = code; } }
const lies = key => store().get(key, { type: 'json' });

// Ändert einen Eintrag nur, wenn ihn zwischendurch niemand anders geändert hat.
async function aendere(key, fn) {
  for (let i = 0; i < 6; i++) {
    const alt = await store().getWithMetadata(key, { type: 'json' });
    if (!alt) return null;
    const erg = await fn(alt.data);
    const { modified } = await store().setJSON(key, alt.data, { onlyIfMatch: alt.etag });
    if (modified) return { daten: alt.data, erg };
    await new Promise(r => setTimeout(r, 40 + Math.random() * 120));
  }
  throw new Fehler(503, 'Gerade ist viel los. Bitte versuche es noch einmal.');
}

const slug = nick => nick.toLowerCase().replace(/ /g, '-').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue');
const sKey = (id, c, s) => `schueler/${id}/${c}/${s}`;
const hash = t => createHash('sha256').update(String(t)).digest('hex');

// Schüler eines Duells. Unveränderte Einträge kommen aus dem Arbeitsspeicher.
const merker = new Map();
async function alleSchueler(id) {
  const { blobs } = await store().list({ prefix: `schueler/${id}/` });
  if (merker.size > 5000) merker.clear();
  const out = await Promise.all(blobs.map(async b => {
    const m = merker.get(b.key);
    if (m && m.etag === b.etag) return m.daten;
    const r = await store().getWithMetadata(b.key, { type: 'json' });
    if (r) merker.set(b.key, { etag: r.etag, daten: r.data });
    return r?.data;
  }));
  return out.filter(Boolean);
}

// ─── Wertung ─────────────────────────────────────────────────────────────────
const laeufe = (s, D) => (s.runde === D.runde ? s.laeufe : {});
const KULANZ = 4000;
const abgelaufen = (lauf, jetzt) => !!lauf.min && jetzt > lauf.start + lauf.min * 60000 + KULANZ;
// Ein Quiz zählt, wenn es fertig ist, die Zeit um ist oder der Tag vorbei ist.
const zaehlt = (lauf, d, tag, n, jetzt) => !!lauf && (lauf.ok.length >= n || abgelaufen(lauf, jetzt) || (d < tag && lauf.ok.length > 0));
const richtig = lauf => lauf.ok.filter(Boolean).length;
const punkte = (lauf, d) => richtig(lauf) * (d === FINALE ? 20 : 10);

function stand(D, schueler, tag, jetzt) {
  const tage = Array.from({ length: TAGE }, (_, d) => {
    const offen = d <= tag, verdeckt = d === FINALE && tag === FINALE, n = D.plan[d].qs.length;
    const je = [0, 1].map(c => {
      const l = schueler.filter(s => s.c === c).map(s => laeufe(s, D)[d]).filter(x => zaehlt(x, d, tag, n, jetzt));
      const anteil = l.length / Math.max(D.sizes[c], l.length, 1);
      return { gespielt: l.length, anteil, punkte: l.length ? Math.round(l.reduce((s, x) => s + punkte(x, d), 0) / l.length + 5 * n * anteil) : 0 };
    });
    return { offen, verdeckt, gespielt: je.map(x => x.gespielt), anteil: je.map(x => x.anteil), punkte: verdeckt ? null : je.map(x => x.punkte) };
  });
  return {
    tag, tage,
    gesamt: [0, 1].map(c => tage.reduce((s, t) => s + (t.offen && t.punkte ? t.punkte[c] : 0), 0)),
    joker: [0, 1].map(c => tage.slice(0, FINALE).filter(t => t.anteil[c] >= JOKER_AB).length),
  };
}

// ─── Eingaben der Lehrkraft prüfen ───────────────────────────────────────────
const kurz = (s, max) => String(s ?? '').trim().slice(0, max);
function pruefeEinstellungen(b) {
  const f = {
    subject: kurz(b.subject, 40), grade: kurz(b.grade, 30), topic: kurz(b.topic, 120),
    names: [0, 1].map(i => kurz(b.names?.[i], 16)), sizes: [0, 1].map(i => Number(b.sizes?.[i])),
    n: Number(b.n), time: Number(b.time),
  };
  if (!f.subject) throw new Fehler(400, 'Bitte ein Fach angeben.');
  if (!f.grade) throw new Fehler(400, 'Bitte eine Klassenstufe angeben.');
  if (!f.names[0] || !f.names[1]) throw new Fehler(400, 'Bitte beide Klassen benennen.');
  if (f.names[0].toLowerCase() === f.names[1].toLowerCase()) throw new Fehler(400, 'Die beiden Klassen brauchen verschiedene Namen.');
  if (f.sizes.some(s => !Number.isInteger(s) || s < 1 || s > 60)) throw new Fehler(400, 'Die Klassengröße muss zwischen 1 und 60 liegen.');
  if (!Number.isInteger(f.n) || f.n < MIN_FRAGEN || f.n > MAX_FRAGEN) throw new Fehler(400, `Ein Quiz hat ${MIN_FRAGEN} bis ${MAX_FRAGEN} Fragen.`);
  if (!Number.isInteger(f.time) || f.time < 0 || f.time > MAX_MINUTEN) throw new Fehler(400, `Das Zeitlimit liegt zwischen 0 und ${MAX_MINUTEN} Minuten.`);
  return f;
}
function pruefeFragen(qs) {
  if (!Array.isArray(qs) || qs.length > 200) throw new Fehler(400, 'Die Fragen fehlen.');
  const bad = qs.findIndex(q => !frageGueltig(q));
  if (bad >= 0) throw new Fehler(400, `Frage ${bad + 1} ist noch nicht vollständig: Sie braucht einen Text und vier verschiedene Antworten.`);
  const da = new Set();
  return qs.map(q => ({ question: kurz(q.question, 500), options: q.options.map(o => kurz(o, 250)), correct: q.correct, explanation: kurz(q.explanation, 600) }))
    .filter(q => !da.has(q.question) && da.add(q.question));
}
// Verteilt Fragen auf die Tage ab `von`. Reichen sie nicht, wiederholen sie sich.
function verteile(plan, qs, n, time, von) {
  const alt = plan.slice(0, von).flatMap(t => t.qs), neu = new Set(qs.map(q => q.question));
  const vorrat = [...qs, ...alt.filter(q => !neu.has(q.question))];
  if (von < TAGE && vorrat.length < n) throw new Fehler(400, `Es fehlen Fragen. Für ein Quiz mit ${n} Fragen brauchst du noch ${n - vorrat.length}.`);
  const out = plan.slice(0, von);
  for (let d = von, k = 0; d < TAGE; d++, k += n) out.push({ time, qs: Array.from({ length: n }, (_, i) => vorrat[(k + i) % vorrat.length]) });
  return out;
}
function termine(b) {
  const start = b.start === undefined ? heuteBerlin() : String(b.start);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(start))) throw new Fehler(400, 'Bitte einen Starttag wählen.');
  if (start < heuteBerlin()) throw new Fehler(400, 'Der Starttag liegt in der Vergangenheit.');
  if (Date.parse(start) > Date.now() + 370 * 864e5) throw new Fehler(400, 'Der Starttag liegt zu weit in der Zukunft.');
  return spielplan(start);
}
async function neuerCode(id, c, name) {
  const teil = normCode(name).slice(0, 8) || 'KLASSE';
  for (let i = 0; i < 20; i++) {
    const code = `${WOERTER[randomInt(WOERTER.length)]}-${teil}-${randomInt(100, 1000)}`;
    if ((await store().setJSON('code/' + normCode(code), { id, c }, { onlyIfNew: true })).modified) return code;
  }
  throw new Fehler(503, 'Es konnte kein Klassencode erstellt werden. Bitte versuche es noch einmal.');
}

// ─── Lehrkraft ───────────────────────────────────────────────────────────────
async function lehrkraft(req) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
  const url = process.env.SUPABASE_URL, key = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Fehler(500, 'Supabase-Konfiguration fehlt.');
  if (!token) throw new Fehler(401, 'Bitte melde dich an.');
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
  if (r.status >= 500) throw new Fehler(503, 'Die Anmeldung konnte gerade nicht geprüft werden.');
  const u = r.ok ? await r.json() : null;
  if (!u?.id) throw new Fehler(401, 'Bitte melde dich neu an.');
  return u.id;
}
const idOk = id => { if (!/^[a-f0-9]{16}$/.test(String(id))) throw new Fehler(404, 'Dieses Duell gibt es nicht.'); return id; };
async function meins(uid, id) {
  const D = await lies('duell/' + idOk(id));
  if (!D || D.owner !== uid) throw new Fehler(404, 'Dieses Duell gibt es nicht.');
  return D;
}
async function aendereMeins(uid, id, fn) {
  await meins(uid, id);
  const r = await aendere('duell/' + id, async D => { await fn(D); D.zuletzt = Date.now(); });
  if (!r) throw new Fehler(404, 'Dieses Duell gibt es nicht.');
  return r.daten;
}
async function lehrerAnsicht(D) {
  const jetzt = Date.now(), tag = aktuellerTag(D, jetzt), schueler = await alleSchueler(D.id), stat = new Map();
  for (const s of schueler) for (const [d, l] of Object.entries(laeufe(s, D))) {
    if (Number(d) === FINALE && tag <= FINALE) continue;
    l.ok.forEach((ok, i) => {
      const q = D.plan[d].qs[i], x = stat.get(q.question) || { frage: q.question, loesung: q.options[q.correct], n: 0, ok: 0 };
      x.n++; x.ok += ok ? 1 : 0; stat.set(q.question, x);
    });
  }
  const gespielt = new Set(D.plan.slice(0, tag + 1).flatMap(t => t.qs.map(q => q.question))), da = new Set();
  return {
    id: D.id, subject: D.subject, grade: D.grade, topic: D.topic, names: D.names, sizes: D.sizes, codes: D.codes, open: D.open,
    n: D.n, time: D.time, manuell: D.manuell, termine: D.termine, runde: D.runde, ...stand(D, schueler, tag, jetzt),
    rest: D.plan.slice(tag + 1).flatMap(t => t.qs).filter(q => !gespielt.has(q.question) && !da.has(q.question) && da.add(q.question)),
    schueler: schueler.map(s => ({ c: s.c, slug: s.slug, nick: s.nick, symbol: s.sym != null })).sort((a, b) => a.nick.localeCompare(b.nick, 'de')),
    schwer: [...stat.values()].sort((a, b) => a.ok / a.n - b.ok / b.n).slice(0, 3),
  };
}
async function loescheDuell(D) {
  const { blobs } = await store().list({ prefix: `schueler/${D.id}/` });
  await Promise.all([...blobs.map(b => b.key), ...D.codes.map(c => 'code/' + normCode(c)), `lehrer/${D.owner}/${D.id}`].map(k => store().delete(k)));
  await store().delete('duell/' + D.id);
}

const LEHRER = {
  async liste(uid) {
    const { blobs } = await store().list({ prefix: `lehrer/${uid}/` });
    const l = (await Promise.all(blobs.map(b => lies('duell/' + b.key.split('/')[2])))).filter(Boolean);
    return { duelle: l.sort((a, b) => b.zuletzt - a.zuletzt).map(D => ({ id: D.id, names: D.names, subject: D.subject, grade: D.grade, topic: D.topic, tag: aktuellerTag(D), termine: D.termine, manuell: D.manuell })) };
  },
  async anlegen(uid, b) {
    const f = pruefeEinstellungen(b), qs = pruefeFragen(b.qs), id = randomBytes(8).toString('hex');
    if ((await store().list({ prefix: `lehrer/${uid}/` })).blobs.length >= 50) throw new Fehler(400, 'Du hast schon 50 Duelle. Bitte lösche zuerst ein altes.');
    const plan = verteile([], qs, f.n, f.time, 0), t = termine(b);
    const codes = [await neuerCode(id, 0, f.names[0]), await neuerCode(id, 1, f.names[1])];
    const D = { id, owner: uid, ...f, codes, open: [true, true], plan, manuell: !!b.manuell, tag: 0, termine: t, runde: 1, erstellt: Date.now(), zuletzt: Date.now() };
    await store().setJSON('duell/' + id, D);
    await store().setJSON(`lehrer/${uid}/${id}`, { id });
    return lehrerAnsicht(D);
  },
  async holen(uid, b) { return lehrerAnsicht(await meins(uid, b.id)); },
  // Änderungen gelten erst ab dem nächsten Spieltag, damit beide Klassen dieselben Bedingungen haben.
  async aendern(uid, b) {
    const f = pruefeEinstellungen(b), qs = pruefeFragen(b.qs);
    return lehrerAnsicht(await aendereMeins(uid, b.id, D => { D.plan = verteile(D.plan, qs, f.n, f.time, Math.max(0, Math.min(TAGE, aktuellerTag(D) + 1))); Object.assign(D, f); }));
  },
  // Neue Runde mit denselben Klassen: Links, Spitznamen und Symbole bleiben, Punkte beginnen bei null.
  async neueRunde(uid, b) {
    const f = pruefeEinstellungen(b), qs = pruefeFragen(b.qs), plan = verteile([], qs, f.n, f.time, 0), t = termine(b);
    return lehrerAnsicht(await aendereMeins(uid, b.id, D => Object.assign(D, f, { plan, termine: t, manuell: !!b.manuell, tag: 0, runde: D.runde + 1 })));
  },
  async naechsterTag(uid, b) {
    return lehrerAnsicht(await aendereMeins(uid, b.id, D => { if (!D.manuell) throw new Fehler(400, 'Dieses Duell läuft nach Kalender.'); if (D.tag === b.von && D.tag < TAGE) D.tag++; }));
  },
  async beitritt(uid, b) { const c = b.c ? 1 : 0; return lehrerAnsicht(await aendereMeins(uid, b.id, D => { D.open[c] = !!b.offen; })); },
  async neuerLink(uid, b) {
    const c = b.c ? 1 : 0, vor = await meins(uid, b.id), code = await neuerCode(vor.id, c, vor.names[c]);
    let alt;
    const D = await aendereMeins(uid, b.id, x => { alt = x.codes[c]; x.codes[c] = code; });
    await store().delete('code/' + normCode(alt));
    return lehrerAnsicht(D);
  },
  async symbolWeg(uid, b) {
    const D = await meins(uid, b.id);
    await aendere(sKey(D.id, b.c ? 1 : 0, kurz(b.slug, 60)), s => { s.sym = null; s.falsch = 0; s.sperre = 0; });
    return lehrerAnsicht(D);
  },
  async entfernen(uid, b) { const D = await meins(uid, b.id); await store().delete(sKey(D.id, b.c ? 1 : 0, kurz(b.slug, 60))); return lehrerAnsicht(D); },
  async loeschen(uid, b) { await loescheDuell(await meins(uid, b.id)); return { ok: true }; },
};

// ─── Schüler ─────────────────────────────────────────────────────────────────
async function perCode(code) {
  const k = normCode(code), z = k && k.length <= 40 ? await lies('code/' + k) : null, D = z && await lies('duell/' + z.id);
  if (!D) throw new Fehler(404, 'Diesen Code gibt es nicht. Schau noch einmal auf das Plakat.', 'code');
  return { D, c: z.c };
}
const plaetzeFrei = (D, c, schueler) => D.open[c] && schueler.filter(s => s.c === c).length < D.sizes[c];
const neuesToken = s => { const t = randomBytes(24).toString('base64url'); s.tokens = [...(s.tokens || []), hash(t)].slice(-5); return t; };
const ausweis = (D, s, token) => ({ id: D.id, c: s.c, slug: s.slug, token });

async function eingeloggt(b) {
  const c = b.c ? 1 : 0, key = sKey(idOk(b.id), c, kurz(b.slug, 60)), [D, s] = await Promise.all([lies('duell/' + b.id), lies(key)]);
  const h = Buffer.from(hash(b.token || ''));
  if (!D || !s || !(s.tokens || []).some(t => timingSafeEqual(Buffer.from(t), h))) throw new Fehler(401, 'Dieses Handy ist nicht mehr angemeldet. Scanne den QR-Code deiner Klasse.', 'abgemeldet');
  return { D, s, key, tag: aktuellerTag(D) };
}
async function schuelerAnsicht(D, s) {
  const jetzt = Date.now(), tag = aktuellerTag(D, jetzt), st = stand(D, await alleSchueler(D.id), tag, jetzt), L = laeufe(s, D);
  const heute = tag >= 0 && tag < TAGE ? D.plan[tag] : null;
  return {
    nick: s.nick, c: s.c, names: D.names, subject: D.subject, grade: D.grade, topic: D.topic, manuell: D.manuell, termine: D.termine,
    tag, gesamt: st.gesamt, joker: st.joker[s.c],
    heute: heute && { n: heute.qs.length, time: heute.time, begonnen: !!L[tag] && !zaehlt(L[tag], tag, tag, heute.qs.length, jetzt), fertig: zaehlt(L[tag], tag, tag, heute.qs.length, jetzt) },
    woche: D.plan.map((t, d) => (L[d] && zaehlt(L[d], d, tag, t.qs.length, jetzt) ? { richtig: richtig(L[d]), n: t.qs.length, punkte: d === FINALE && tag === FINALE ? null : punkte(L[d], d) } : null)),
  };
}
// Lösungen verlassen den Server erst, wenn die Frage beantwortet ist.
function laufAnsicht(D, lauf, d) {
  const qs = D.plan[d].qs;
  return {
    d, i: lauf.ok.length, finale: d === FINALE, joker: lauf.joker - lauf.weg.filter(Boolean).length, weg: lauf.weg[lauf.ok.length] || [],
    rest: lauf.min ? Math.max(0, lauf.start + lauf.min * 60000 - Date.now()) : null,
    fragen: qs.map((q, i) => ({ frage: q.question, optionen: lauf.ord[i].map(o => q.options[o]) })),
  };
}
function laufHeute(D, s, tag, d) {
  const lauf = laeufe(s, D)[tag];
  if (Number(d) !== tag || !lauf) throw new Fehler(409, 'Dieses Quiz ist nicht mehr offen.', 'zu');
  if (lauf.ok.length >= D.plan[tag].qs.length || abgelaufen(lauf, Date.now())) throw new Fehler(409, 'Dieses Quiz ist schon beendet.', 'zu');
  return lauf;
}
const mische = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const SCHUELER = {
  async klasse(b) {
    const { D, c } = await perCode(b.code), alle = await alleSchueler(D.id);
    return { id: D.id, c, name: D.names[c], frei: plaetzeFrei(D, c, alle), offen: D.open[c], dabei: alle.filter(s => s.c === c).map(s => ({ slug: s.slug, nick: s.nick, neu: s.sym == null })).sort((x, y) => x.nick.localeCompare(y.nick, 'de')) };
  },
  async beitreten(b) {
    const { D, c } = await perCode(b.code), sym = Number(b.sym);
    if (!istSpitzname(b.nick)) throw new Fehler(400, 'Bitte wähle einen der Spitznamen aus.');
    if (!Number.isInteger(sym) || !SYMBOLE[sym]) throw new Fehler(400, 'Bitte wähle ein Symbol.');
    if (!plaetzeFrei(D, c, await alleSchueler(D.id))) throw new Fehler(403, 'Neue Spitznamen gehen gerade nicht. Frag deine Lehrkraft.', 'voll');
    const s = { c, slug: slug(b.nick), nick: b.nick, sym, runde: D.runde, laeufe: {}, seit: Date.now() }, token = neuesToken(s);
    if (!(await store().setJSON(sKey(D.id, c, s.slug), s, { onlyIfNew: true })).modified) throw new Fehler(409, 'Diesen Spitznamen hat gerade jemand genommen. Such dir einen anderen aus.', 'vergeben');
    return { ausweis: ausweis(D, s, token), ...(await schuelerAnsicht(D, s)) };
  },
  async zurueck(b) {
    const { D, c } = await perCode(b.code), sym = Number(b.sym);
    if (!Number.isInteger(sym) || !SYMBOLE[sym]) throw new Fehler(400, 'Bitte wähle ein Symbol.');
    const r = await aendere(sKey(D.id, c, kurz(b.slug, 60)), s => {
      const jetzt = Date.now();
      if (s.sym == null) { s.sym = sym; s.falsch = 0; return { token: neuesToken(s) }; }
      if ((s.sperre || 0) > jetzt) return { warten: s.sperre - jetzt };
      if (s.sym === sym) { s.falsch = 0; return { token: neuesToken(s) }; }
      s.falsch = (s.falsch || 0) + 1;
      if (s.falsch % 3) return { falsch: true };
      // Nach je drei Fehlversuchen wird die Pause länger: 1 Minute, 5 Minuten, 25 Minuten …
      s.sperre = jetzt + Math.min(864e5, 60000 * 5 ** (s.falsch / 3 - 1));
      return { warten: s.sperre - jetzt };
    });
    if (!r) throw new Fehler(404, 'Diesen Spitznamen gibt es nicht mehr.', 'weg');
    if (r.erg.falsch) throw new Fehler(403, 'Das war nicht dein Symbol. Versuch es noch einmal.', 'falsch');
    if (r.erg.warten) { const m = Math.ceil(r.erg.warten / 60000); throw new Fehler(429, `Zu oft falsch. Warte ${m === 1 ? 'eine Minute' : m + ' Minuten'} oder lass das Symbol von deiner Lehrkraft zurücksetzen.`, 'falsch'); }
    return { ausweis: ausweis(D, r.daten, r.erg.token), ...(await schuelerAnsicht(D, r.daten)) };
  },
  async ich(b) { const { D, s } = await eingeloggt(b); return schuelerAnsicht(D, s); },
  async spielen(b) {
    const { D, key, tag } = await eingeloggt(b);
    if (tag < 0 || tag >= TAGE) throw new Fehler(409, 'Gerade ist kein Quiz offen.', 'zu');
    const joker = tag === FINALE ? stand(D, await alleSchueler(D.id), tag, Date.now()).joker[b.c ? 1 : 0] : 0;
    const r = await aendere(key, s => {
      if (s.runde !== D.runde) { s.runde = D.runde; s.laeufe = {}; }
      s.laeufe[tag] ||= { start: Date.now(), min: D.plan[tag].time, ord: D.plan[tag].qs.map(() => mische([0, 1, 2, 3])), ok: [], weg: [], joker };
      laufHeute(D, s, tag, tag);
    });
    if (!r) throw new Fehler(401, 'Dieses Handy ist nicht mehr angemeldet.', 'abgemeldet');
    return laufAnsicht(D, r.daten.laeufe[tag], tag);
  },
  async antwort(b) {
    const { D, key, tag } = await eingeloggt(b), wahl = Number(b.wahl);
    if (![0, 1, 2, 3].includes(wahl)) throw new Fehler(400, 'Ungültige Antwort.');
    const r = await aendere(key, s => {
      const l = laufHeute(D, s, tag, b.d), i = l.ok.length;
      if (Number(b.i) !== i) throw new Fehler(409, 'Diese Frage ist schon beantwortet.', 'weiter');
      if ((l.weg[i] || []).includes(wahl)) throw new Fehler(400, 'Diese Antwort hat der Joker entfernt.');
      const q = D.plan[tag].qs[i], ok = l.ord[i][wahl] === q.correct;
      l.ok.push(ok);
      return { ok, loesung: l.ord[i].indexOf(q.correct), erklaerung: q.explanation, punkte: tag === FINALE ? 20 : 10, fertig: l.ok.length >= D.plan[tag].qs.length };
    });
    if (!r) throw new Fehler(401, 'Dieses Handy ist nicht mehr angemeldet.', 'abgemeldet');
    return r.erg;
  },
  async joker(b) {
    const { D, key, tag } = await eingeloggt(b);
    const r = await aendere(key, s => {
      const l = laufHeute(D, s, tag, b.d), i = l.ok.length;
      if (l.weg[i]) return;
      if (l.weg.filter(Boolean).length >= l.joker) throw new Fehler(409, 'Alle Joker sind verbraucht.');
      while (l.weg.length < i) l.weg.push(null);
      l.weg[i] = mische([0, 1, 2, 3].filter(w => l.ord[i][w] !== D.plan[tag].qs[i].correct)).slice(0, 2);
    });
    if (!r) throw new Fehler(401, 'Dieses Handy ist nicht mehr angemeldet.', 'abgemeldet');
    return laufAnsicht(D, r.daten.laeufe[tag], tag);
  },
};

const antwort = (status, daten) => new Response(JSON.stringify(daten), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export default async function handler(req) {
  if (req.method !== 'POST') return antwort(405, { error: 'Method not allowed' });
  try {
    const b = await req.json().catch(() => { throw new Fehler(400, 'Ungültiger Request-Body'); });
    const [rolle, name] = String(b?.aktion).split('.');
    const fn = rolle === 'lehrer' && Object.hasOwn(LEHRER, name) ? LEHRER[name] : rolle === 'schueler' && Object.hasOwn(SCHUELER, name) ? SCHUELER[name] : null;
    if (!fn) throw new Fehler(400, 'Unbekannte Aktion');
    return antwort(200, rolle === 'lehrer' ? await fn(await lehrkraft(req), b) : await fn(b));
  } catch (e) {
    if (e instanceof Fehler) return antwort(e.status, { error: e.message, code: e.code });
    console.error('duell', e);
    return antwort(500, { error: 'Das hat nicht geklappt. Bitte versuche es noch einmal.' });
  }
}

// Für die Aufräum-Funktion: löscht Duelle samt Schülerdaten 12 Monate nach der letzten Änderung.
export async function raeumeAuf(jetzt = Date.now()) {
  let n = 0;
  for (const b of (await store().list({ prefix: 'duell/' })).blobs) {
    const D = await lies(b.key);
    if (D && jetzt - D.zuletzt > 365 * 864e5) { await loescheDuell(D); n++; }
  }
  return n;
}
