import { useState, useEffect, useRef, useCallback } from 'react';
import qrcode from 'qrcode-generator';
import { TAGE, FINALE, MIN_FRAGEN, MAX_FRAGEN, MAX_MINUTEN, ADJEKTIVE, TIERE, SYMBOLE, heuteBerlin, werktagAb, spielplan, frageGueltig } from '../shared/duell.mjs';
import BEISPIELE from './duellBeispiele.js';
import { leseDateien } from './duellMaterial.js';
import './duell.css';

// ─── Gemeinsames ─────────────────────────────────────────────────────────────
async function ruf(aktion, daten = {}, token) {
  let r;
  try {
    r = await fetch('/.netlify/functions/duell', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ aktion, ...daten }) });
  } catch { throw Object.assign(new Error('Keine Verbindung. Prüfe dein Internet und versuche es noch einmal.'), { code: 'netz' }); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Das hat nicht geklappt. Bitte versuche es noch einmal.'), { code: d.code, status: r.status });
  return d;
}
// Im Layout scrollt body statt window, deshalb beide zurücksetzen.
const nachOben = () => { window.scrollTo(0, 0); document.body.scrollTop = 0; };
const link = code => `${window.location.origin}/k/${code.toLowerCase()}`;
export function codeAusPfad() {
  const m = window.location.pathname.match(/^\/k(?:\/([^/]*))?\/?$/);
  if (!m) return null;
  try { return decodeURIComponent(m[1] || ''); } catch { return ''; }
}
const datum = (iso, opt) => new Date(iso + 'T12:00:00Z').toLocaleDateString('de-DE', { timeZone: 'UTC', ...opt });
const tagName = (D, d) => (D.manuell ? (d === FINALE ? 'Finale' : `Tag ${d + 1}`) : datum(D.termine[d], { weekday: 'long' }));
const minuten = t => (t ? `${t} ${t === 1 ? 'Minute' : 'Minuten'}` : 'Kein Limit');
const thema = D => [D.subject, /^\d+$/.test(D.grade) ? 'Klasse ' + D.grade : D.grade, D.topic].filter(Boolean).join(' · ');
const nPunkte = g => `${g} ${g === 1 ? 'Punkt' : 'Punkte'}`;

const Kind = ({ x, farbe, haut, haar, rechts }) => (
  <g transform={`translate(${x} 100) scale(${rechts ? -1 : 1} 1)`} strokeLinecap="round" strokeLinejoin="round" fill="none">
    <path d="M-24 30L-18 52L4 66M-24 30L-40 52L-28 68" stroke="#0b1120" strokeWidth="12" /><path d="M4 66h7M-28 68h7" stroke="#f4f5fb" strokeWidth="9" />
    <path d="M-25 26L-40-6" stroke={farbe} strokeWidth="27" /><path d="M-36-4L-14 12L4 0" stroke={haut} strokeWidth="8" /><path d="M-37-6L-22 6" stroke={farbe} strokeWidth="13" />
    <circle cx="-47" cy="-35" r="16" fill={haut} /><path d="M-63-34a16 17 0 0 1 28-13q-10 8-17 7q-2 9-6 15q-5-3-5-9z" fill={haar} /><path d="M-38-35v2M-41-27q4 1 6-1" stroke="#0b1120" strokeWidth="2.6" />
  </g>
);
function Tauziehen({ diff }) {
  const x = 320 + Math.max(-26, Math.min(26, diff * 0.9));
  return (
    <svg className="tug" viewBox="0 0 640 190" role="img" aria-label="Zwei Klassen beim Tauziehen">
      <path d="M0 168q320-14 640 0v22H0z" fill="#2c3963" /><path d="M320 148v34" stroke="#f4f5fb" strokeWidth="3" strokeDasharray="6 5" />
      <path d={`M${x - 262} 101H${x + 262}`} stroke="#d9b98a" strokeWidth="7" strokeLinecap="round" /><path d={`M${x - 262} 103H${x + 262}`} stroke="#a98456" strokeWidth="2" strokeDasharray="7 6" />
      <path d={`M${x + 13} 98v34l-13-7-13 7V98z`} fill="#f87171" />
      {[[-80, '#c98d63', '#1d1512'], [-155, '#f0c3a0', '#7a4526'], [-230, '#8a5a3c', '#0b0a0d']].map(k => <Kind key={k[0]} x={x + k[0]} farbe="#5b6ef5" haut={k[1]} haar={k[2]} />)}
      {[[80, '#f0c3a0', '#d9a441'], [155, '#8a5a3c', '#17110f'], [230, '#e3ad86', '#4a2c1c']].map(k => <Kind key={k[0]} x={x + k[0]} farbe="#f5a623" haut={k[1]} haar={k[2]} rechts />)}
    </svg>
  );
}
function Punktestand({ D, meine }) {
  const [a, b] = D.gesamt, g = Math.abs(a - b), vorn = a > b ? 0 : 1; let t;
  if (D.tag < 0) t = `Das Duell startet am ${datum(D.termine[0], { weekday: 'long', day: 'numeric', month: 'long' })}.`;
  else if (D.tag > FINALE) t = !a && !b ? 'Niemand hat gespielt.' : g ? `${D.names[vorn]} gewinnt das Duell mit ${g === 1 ? 'einem Punkt' : g + ' Punkten'} Vorsprung.` : 'Unentschieden!';
  else {
    t = !a && !b ? 'Noch gibt es keine Punkte.' : meine == null ? (g ? `${D.names[vorn]} führt mit ${g === 1 ? 'einem Punkt' : g + ' Punkten'}.` : 'Gleichstand.')
      : !g ? 'Gleichstand. Jede Antwort zählt.' : meine === vorn ? `Ihr führt mit ${g === 1 ? 'einem Punkt' : g + ' Punkten'}.` : `Euch ${g === 1 ? 'fehlt' : 'fehlen'} ${nPunkte(g)} auf ${D.names[vorn]}.`;
    if (D.tag === FINALE) t += D.manuell ? ' Das Finale wird danach aufgedeckt.' : ` Das Finale wird am ${datum(D.termine[TAGE], { weekday: 'long' })} aufgedeckt.`;
  }
  return (
    <section className="stage">
      <div className="score"><div className="ca"><span>{D.names[0]}</span><b>{a}</b></div><span className="soft">zu</span><div className="cb"><span>{D.names[1]}</span><b>{b}</b></div></div>
      <Tauziehen diff={b - a} /><p>{t}</p>
    </section>
  );
}
function QR({ code }) {
  const q = qrcode(0, 'M'); q.addData(link(code)); q.make();
  const n = q.getModuleCount(); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return <span className="qr"><svg viewBox={`0 0 ${n} ${n}`} role="img" aria-label={`QR-Code für ${code}`} shapeRendering="crispEdges"><path d={d} fill="#000" /></svg></span>;
}

// ─── Schüler ─────────────────────────────────────────────────────────────────
// Das Handy merkt sich genau eine Klasse und einen Spitznamen.
const KEY = 'quizblatt_duell';
const ladeAusweis = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const merkeAusweis = a => { try { a ? localStorage.setItem(KEY, JSON.stringify(a)) : localStorage.removeItem(KEY); } catch { /* privater Modus */ } };
const mische = a => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(x => x[1]);
const freieNamen = dabei => { const weg = new Set(dabei.map(s => s.nick)); return mische(ADJEKTIVE.flatMap(a => TIERE.map(t => `${a} ${t}`)).filter(n => !weg.has(n))).slice(0, 8); };

export function DuellSchueler({ showToast }) {
  const [sicht, setSicht] = useState('laden');
  const [klasse, setKlasse] = useState(null);   // geöffnete Klasse: {code, id, c, name, frei, offen, dabei}
  const [namen, setNamen] = useState([]);
  const [wahl, setWahl] = useState(null);       // {nick} neu oder {slug, nick, neu} zurück
  const [ich, setIch] = useState(null);
  const [lauf, setLauf] = useState(null);
  const [erg, setErg] = useState(null);         // Ergebnis der gerade beantworteten Frage
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const ausweis = useRef(ladeAusweis());

  const zeige = s => { setErr(''); setSicht(s); nachOben(); };
  const tu = async fn => { if (busy) return; setBusy(true); setErr(''); try { await fn(); } catch (e) { fehler(e); } finally { setBusy(false); } };
  const fehler = e => {
    if (e.code === 'abgemeldet') { ausweis.current = null; merkeAusweis(null); setIch(null); setLauf(null); setSicht('start'); }
    else if (e.code === 'zu') { heim().catch(() => {}); }
    setErr(e.message);
  };
  const starte = async a => { const l = await ruf('schueler.spielen', a); setErg(null); setLauf({ ...l, ende: l.rest == null ? 0 : Date.now() + l.rest }); zeige('spiel'); };
  const heim = async () => { const x = await ruf('schueler.ich', ausweis.current); setIch(x); setLauf(null); setErg(null); zeige('heim'); return x; };

  // Klassenlink geöffnet: Ein bekanntes Handy springt direkt ins heutige Quiz, ein neues wählt Spitzname und Symbol.
  const oeffne = async c => {
    const a = ausweis.current;
    const k = c ? { code: c, ...(await ruf('schueler.klasse', { code: c })) } : null;
    if (a) {
      try {
        const x = await ruf('schueler.ich', a); setIch(x);
        if (k && (k.id !== a.id || k.c !== a.c)) { setKlasse(k); return zeige('fremd'); }
        if (x.heute && !x.heute.fertig) return starte(a);
        return zeige('heim');
      } catch (e) { if (e.code !== 'abgemeldet') throw e; ausweis.current = null; merkeAusweis(null); setIch(null); }
    }
    if (!k) return zeige('start');
    setKlasse(k); setNamen(freieNamen(k.dabei)); zeige('wer');
  };
  const erstes = useRef(false);
  useEffect(() => {
    if (erstes.current) return; erstes.current = true;
    oeffne(codeAusPfad()).catch(e => { setSicht('start'); setErr(e.message); });
  }, []);

  const drin = r => { ausweis.current = r.ausweis; merkeAusweis(r.ausweis); setIch(r); };
  const symbol = i => tu(async () => {
    try {
      if (wahl.slug) {
        drin(await ruf('schueler.zurueck', { code: klasse.code, slug: wahl.slug, sym: i })); showToast(`Willkommen zurück, ${wahl.nick}`, 'success');
        const x = await ruf('schueler.ich', ausweis.current);
        return x.heute && !x.heute.fertig ? starte(ausweis.current) : heim();
      }
      drin(await ruf('schueler.beitreten', { code: klasse.code, nick: wahl.nick, sym: i })); zeige('heim'); showToast('Dieses Handy merkt sich dich ab jetzt', 'success');
    } catch (e) {
      if (['vergeben', 'voll', 'weg'].includes(e.code)) { const k = { code: klasse.code, ...(await ruf('schueler.klasse', { code: klasse.code })) }; setKlasse(k); setNamen(freieNamen(k.dabei)); setSicht('wer'); }
      throw e;
    }
  });
  const antworte = w => tu(async () => {
    try { const r = await ruf('schueler.antwort', { ...ausweis.current, d: lauf.d, i: lauf.i, wahl: w }); setErg({ ...r, wahl: w }); }
    catch (e) { if (e.code === 'weiter') return starte(ausweis.current); throw e; }
  });
  const weiter = () => (erg.fertig ? tu(heim) : (setLauf(l => ({ ...l, i: l.i + 1, weg: [] })), setErg(null), nachOben()));
  const joker = () => tu(async () => { const l = await ruf('schueler.joker', { ...ausweis.current, d: lauf.d }); setLauf(x => ({ ...x, joker: l.joker, weg: l.weg })); });

  // Uhr
  const [jetzt, setJetzt] = useState(Date.now());
  useEffect(() => {
    if (sicht !== 'spiel' || !lauf?.ende) return;
    const t = setInterval(() => setJetzt(Date.now()), 500); setJetzt(Date.now());
    return () => clearInterval(t);
  }, [sicht, lauf?.ende]);
  const vorbei = sicht === 'spiel' && !!lauf?.ende && jetzt >= lauf.ende;
  useEffect(() => {
    if (!vorbei) return;
    // Der Server wartet kurz auf letzte Antworten, danach steht das Ergebnis fest.
    const t = setTimeout(() => heim().then(() => showToast('Die Zeit ist abgelaufen. Deine Antworten bis hier zählen.')).catch(fehler), 4500);
    return () => clearTimeout(t);
  }, [vorbei]);

  const Fehlerzeile = err ? <p className="err" role="alert">{err}</p> : null;
  let inhalt;
  if (sicht === 'laden') inhalt = <p role="status">Einen Moment …</p>;

  if (sicht === 'start') inhalt = <>
    <div><h1>Scanne den QR-Code deiner Klasse</h1><p className="soft">Er hängt in eurem Klassenzimmer. Du brauchst kein Passwort und keine E-Mail.</p></div>
    <form className="card" onSubmit={e => { e.preventDefault(); tu(() => (code.trim() ? oeffne(code) : Promise.reject(new Error('Bitte gib den Klassencode ein.')))); }}>
      <div><label htmlFor="kd-code">Oder Klassencode vom Plakat eingeben</label><input id="kd-code" value={code} onChange={e => setCode(e.target.value)} maxLength={40} autoComplete="off" autoCapitalize="characters" style={{ fontSize: 22, fontWeight: 700 }} /></div>
      {Fehlerzeile}<button className="main big" disabled={busy}>Weiter</button>
    </form></>;

  if (sicht === 'fremd') { const n = ich.names[ich.c], gleich = klasse.id === ausweis.current?.id; inhalt = <>
    <div><h1>Dieses Handy gehört zur {n}</h1><p className="soft">Du hast den Link {gleich ? `der ${klasse.name}` : 'einer anderen Klasse'} geöffnet. Mitspielen kannst du nur für deine eigene Klasse.</p></div>
    {Fehlerzeile}<button className="gold big" disabled={busy} onClick={() => tu(() => oeffne(''))}>Weiter zur {n}</button>
    <p className="soft">Falsche Klasse erwischt? Deine Lehrkraft kann deinen Spitznamen entfernen, dann kannst du neu beitreten.</p></>; }

  if (sicht === 'wer') inhalt = <>
    <div><h1>Wer bist du?</h1><p className="soft">Du bist bei der {klasse.name}.</p></div>{Fehlerzeile}
    {klasse.dabei.length > 0 && <section className="card"><h2>Ich war schon dabei</h2><div className="pick">{klasse.dabei.map(s => <button key={s.slug} onClick={() => { setWahl(s); zeige('symbol'); }}>{s.nick}</button>)}</div></section>}
    {klasse.frei
      ? <section className="card"><h2>Ich bin neu: Such dir einen Spitznamen aus</h2><div className="pick">{namen.map(n => <button key={n} onClick={() => { setWahl({ nick: n }); zeige('symbol'); }}>{n}</button>)}</div><div><button className="quiet" onClick={() => setNamen(freieNamen(klasse.dabei))}>Andere Namen zeigen</button></div></section>
      : <section className="card"><h2>{klasse.offen ? 'Alle Plätze sind belegt' : 'Der Beitritt ist geschlossen'}</h2><p>Neue Spitznamen gehen gerade nicht. {klasse.dabei.length > 0 && 'Wenn du schon dabei warst, tippe oben auf deinen Namen. '}Sonst frag deine Lehrkraft.</p></section>}</>;

  if (sicht === 'symbol') { const kennt = wahl.slug && !wahl.neu; inhalt = <>
    <div><h1>{kennt ? 'Welches Symbol gehört dir?' : 'Wähl dein geheimes Symbol'}</h1><p className="soft">{kennt ? `Tippe auf das Symbol, das du als ${wahl.nick} gewählt hast.` : `Du spielst als ${wahl.nick}. Das Symbol brauchst du nur auf einem neuen Handy. Merk es dir und verrate es niemandem.`}</p></div>
    {Fehlerzeile}<div className="syms">{SYMBOLE.map(([z, n], i) => <button key={n} disabled={busy} onClick={() => symbol(i)}><span aria-hidden="true">{z}</span>{n}</button>)}</div>
    {kennt && <p className="soft">Symbol vergessen? Deine Lehrkraft kann es mit einem Klick zurücksetzen. Deine Punkte bleiben erhalten.</p>}<div><button onClick={() => zeige('wer')}>Zurück</button></div></>; }

  if (sicht === 'heim' && ich) {
    const h = ich.heute, fin = ich.tag === FINALE, eigene = ich.woche.reduce((s, w) => s + (w?.punkte || 0), 0), w = ich.woche[ich.tag];
    inhalt = <>
      <div><h1>Hallo {ich.nick}</h1><p className="soft">Du spielst für {ich.names[ich.c]} · {thema(ich)}</p></div>{Fehlerzeile}
      {h && (h.fertig
        ? <section className="card"><h2>{fin ? 'Finale gespielt' : 'Für heute geschafft'}</h2><p>{w?.richtig} von {w?.n} richtig. {fin ? 'Das Ergebnis wird bald aufgedeckt.' : ich.manuell ? 'Bald wartet das nächste Quiz.' : ich.tag === FINALE - 1 ? `Am ${tagName(ich, FINALE)} ist Finale.` : `Am ${tagName(ich, ich.tag + 1)} wartet das nächste Quiz.`}</p></section>
        : <section className="card"><h2>{fin ? 'Das Finale' : `Deine ${h.n} Fragen für ${ich.manuell ? 'heute' : tagName(ich, ich.tag)}`}</h2><p>{fin ? `Alle bekommen dieselben Fragen, jede zählt doppelt. ${ich.joker ? `Eure Klasse hat ${ich.joker} 50:50-Joker verdient.` : 'Eure Klasse hat keinen Joker verdient.'}` : `${h.time ? '' : `Dauert etwa ${Math.ceil(h.n * 0.6)} Minuten. `}Schon Mitmachen bringt eurer Klasse Punkte.`}{h.time ? ` Du hast ${minuten(h.time)} Zeit. Die Uhr startet mit dem Quiz und läuft auch in der Pause weiter.` : ''}</p>
          <button className="gold big" disabled={busy} onClick={() => tu(() => starte(ausweis.current))}>{h.begonnen ? 'Weiterspielen' : fin ? 'Finale starten' : 'Jetzt spielen'}</button></section>)}
      <Punktestand D={ich} meine={ich.c} />
      <section className="card"><h2>Deine Woche: {nPunkte(eigene)}</h2><div className="ticks">{ich.woche.map((x, d) => <div key={d} className={d === ich.tag ? 'now' : ''}>{ich.manuell ? (d === FINALE ? 'Finale' : d + 1) : datum(ich.termine[d], { weekday: 'short' })}<b>{x ? (x.punkte == null ? '✓' : `${x.richtig}/${x.n}`) : d < ich.tag ? '–' : '·'}</b></div>)}</div><small>Andere Schüler sehen nur die Punkte der ganzen Klasse.</small></section>
      <div className="row"><button disabled={busy} onClick={() => tu(heim)}>Aktualisieren</button></div></>;
  }

  if (sicht === 'spiel' && lauf) {
    const f = lauf.fragen[lauf.i], n = lauf.fragen.length, s = lauf.ende ? Math.max(0, Math.ceil((lauf.ende - jetzt) / 1000)) : 0;
    inhalt = <>
      <div className="row nowrap"><button disabled={busy} onClick={() => tu(heim)}>Pause</button><div className="prog"><i style={{ width: `${((lauf.i + (erg ? 1 : 0)) / n) * 100}%` }} /></div><strong>{lauf.i + 1} / {n}</strong>{lauf.ende > 0 && <span className="clock" role="timer">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>}</div>
      <section className="card" style={{ padding: '28px 22px', textAlign: 'center' }}><h2>{f.frage}</h2></section>
      <div className="ans">{f.optionen.map((o, i) => { const weg = lauf.weg.includes(i); return (
        <button key={i} disabled={!!erg || weg || busy || vorbei} onClick={() => antworte(i)} className={erg ? (i === erg.loesung ? 'right' : i === erg.wahl ? 'wrong' : 'dim') : weg ? 'dim' : ''}><em>{'ABCD'[i]}</em><span>{o}</span>{erg && i === erg.loesung ? <u>Richtig</u> : erg && i === erg.wahl ? <u>Falsch</u> : null}</button>); })}</div>
      {Fehlerzeile}
      {vorbei && !erg && <p role="status">Die Zeit ist um. Dein Ergebnis wird geladen …</p>}
      {!erg && !vorbei && lauf.finale && lauf.joker > 0 && !lauf.weg.length && <button disabled={busy} onClick={joker}>50:50-Joker einsetzen (noch {lauf.joker})</button>}
      {erg && <><section className="card" role="status"><h3>{erg.ok ? `Richtig, ${erg.punkte} Punkte` : `Leider falsch, die richtige Antwort: ${f.optionen[erg.loesung]}`}</h3>{erg.erklaerung && <p>{erg.erklaerung}</p>}</section>
        {!vorbei && <button className="main big" autoFocus disabled={busy} onClick={weiter}>{erg.fertig ? 'Fertig' : 'Nächste Frage'}</button>}</>}</>;
  }
  return <div className="kd"><main className="slim">{inhalt}</main></div>;
}

// ─── Lehrkraft ───────────────────────────────────────────────────────────────
const FAECHER = ['Mathematik', 'Deutsch', 'Englisch', 'Biologie', 'Geschichte', 'Erdkunde', 'Physik', 'Politik'];
const STUFEN = ['5', '6', '7', '8', '9', '10', '11', '12', '13'];
const ENTWURF = 'quizblatt_duell_entwurf';
const leer = () => ({ subject: '', grade: '', topic: '', names: ['', ''], sizes: [25, 25], n: 5, time: 0, manuell: false, start: werktagAb(heuteBerlin()), qs: [] });
const ausDuell = (D, qs) => ({ subject: D.subject, grade: D.grade, topic: D.topic, names: [...D.names], sizes: [...D.sizes], n: D.n, time: D.time, manuell: D.manuell, start: werktagAb(heuteBerlin()), qs });

// Wer beim Anlegen abgemeldet wurde, kommt nach der Anmeldung zurück ins Formular
let zurueckInsFormular = false;

export function DuellLehrer({ supabase, user, onNavigate, onAnmelden, showToast }) {
  const [sicht, setSicht] = useState('liste');  // liste | formular | duell | plakat
  const [liste, setListe] = useState(null);
  const [D, setD] = useState(null);
  const [form, setForm] = useState(null);       // {art: 'neu'|'aendern'|'runde', start: {...}}
  const [plakat, setPlakat] = useState(0);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sicher, setSicher] = useState('');     // Aktion, die ein zweites Tippen braucht

  const ruf2 = useCallback(async (a, d) => {
    const { data: { session } } = await supabase.auth.getSession();
    try { return await ruf('lehrer.' + a, d, session?.access_token); }
    catch (e) {
      // Sitzung auf dem Server beendet: auch hier abmelden, dann erscheint die Anmeldung
      if (e.status === 401) await supabase.auth.signOut({ scope: 'local' });
      throw e;
    }
  }, [supabase]);
  const zeige = s => { setErr(''); setSicher(''); setSicht(s); nachOben(); };
  const ladeListe = useCallback(async () => { setListe(null); try { const l = (await ruf2('liste')).duelle; setListe(l); return l; } catch (e) { setErr(e.message); setListe([]); return null; } }, [ruf2]);
  const neuesDuell = () => {
    let e = null;
    try { e = JSON.parse(localStorage.getItem(ENTWURF)); } catch { /* egal */ }
    const n = { ...leer(), ...e };
    if (n.start < heuteBerlin()) n.start = leer().start;
    setD(null); setForm({ art: 'neu', start: n }); zeige('formular');
  };
  const warAngemeldet = useRef(false);
  const sichtJetzt = useRef(sicht);
  sichtJetzt.current = sicht;
  useEffect(() => {
    if (!user || !supabase) return;
    let weg = false;
    warAngemeldet.current = true;
    ladeListe().then(l => {
      // Ohne eigene Duelle gibt es in der Übersicht nichts zu tun, also gleich zum Formular
      if (weg || !l) return;
      if ((!l.length || zurueckInsFormular) && sichtJetzt.current === 'liste') neuesDuell();
      zurueckInsFormular = false;
    });
    return () => { weg = true; };
  }, [user?.id]);
  const tu = async (fn, ok) => { if (busy) return; setBusy(true); setErr(''); try { await fn(); if (ok) showToast(ok, 'success'); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const aktion = (a, d, ok) => tu(async () => setD(await ruf2(a, { id: D.id, ...d })), ok);
  const zweimal = (k, text, fn) => () => { if (sicher !== k) { setSicher(k); showToast(text); } else { setSicher(''); fn(); } };

  // Punktestand alle 30 Sekunden auffrischen, solange die Seite sichtbar ist
  useEffect(() => {
    if (sicht !== 'duell' || !D) return;
    const t = setInterval(() => { if (!document.hidden) ruf2('holen', { id: D.id }).then(x => setD(alt => (alt?.id === x.id ? x : alt))).catch(() => {}); }, 30000);
    return () => clearInterval(t);
  }, [sicht, D?.id]);

  if (!user) return (
    <div className="kd"><main className="slim">
      <div><button onClick={() => onNavigate('home')}>Startseite</button></div>
      <div><h1>Klassen-Duell</h1><p className="soft">Zwei Klassen sammeln eine Woche lang Punkte, jede wann es ihr passt.</p></div>
      <section className="stage" style={{ paddingTop: 20 }}><Tauziehen diff={0} /></section>
      {warAngemeldet.current && <p className="err" role="alert">Deine Anmeldung ist abgelaufen. Melde dich bitte neu an, danach geht es hier weiter.</p>}
      <button className="main big" onClick={() => { zurueckInsFormular = sicht === 'formular' && form.art === 'neu'; onAnmelden(); }}>Als Lehrkraft anmelden</button>
      <p className="soft">Schüler brauchen kein Konto. Sie scannen den QR-Code ihrer Klasse oder <a href="/k" style={{ color: 'inherit' }}>geben den Klassencode ein</a>.</p>
    </main></div>);

  if (sicht === 'formular') return <Formular key={form.art + (D?.id || '')} {...form} D={D} supabase={supabase} showToast={showToast}
    onAbbruch={() => { if (D && form.art !== 'neu') zeige('duell'); else if (!liste?.length) onNavigate('home'); else { ladeListe(); zeige('liste'); } }}
    onSpeichern={async f => { const r = await ruf2({ neu: 'anlegen', aendern: 'aendern', runde: 'neueRunde' }[form.art], { ...f, id: D?.id }); setD(r); zeige('duell'); showToast(form.art === 'aendern' ? 'Gespeichert' : 'Das Duell steht. Zeig jeder Klasse ihren QR-Code.', 'success'); }} />;

  if (sicht === 'plakat' && D) return (
    <div className="kd"><main className="slim"><div><button onClick={() => zeige('duell')}>Zurück</button></div>
      <section className="poster"><h1>Klassen-Duell {D.names[plakat]}</h1><QR code={D.codes[plakat]} /><p style={{ fontSize: 'clamp(22px,5.4vw,40px)', fontWeight: 700, lineHeight: 1.1, overflowWrap: 'anywhere' }}>{D.codes[plakat]}</p><p style={{ overflowWrap: 'anywhere' }}>{link(D.codes[plakat]).replace(/^https?:\/\//, '')}</p>
        <ol><li>QR-Code mit dem Handy scannen</li><li>Spitzname und Symbol aussuchen</li><li>Jeden Tag {D.n} Fragen spielen</li></ol></section>
      <p className="soft">Häng das Plakat im Klassenzimmer auf. Link und Code gelten auch in den nächsten Runden.</p></main></div>);

  if (sicht === 'duell' && D) {
    const top = Math.max(1, ...D.tage.flatMap(t => t.punkte || [0]));
    return (
      <div className="kd"><main>
        <div><button onClick={() => { ladeListe(); zeige('liste'); }}>Alle Duelle</button></div>
        <div className="row between"><div><h1>{D.names.join(' gegen ')}</h1><p className="soft">{thema(D)}<br />{D.n} Fragen pro Quiz · {D.time ? `${minuten(D.time)} Zeitlimit` : 'kein Zeitlimit'}</p></div>
          <div className="row"><button onClick={() => { setForm({ art: 'aendern', start: ausDuell(D, D.rest) }); zeige('formular'); }}>Duell bearbeiten</button></div></div>
        {err && <p className="err" role="alert">{err}</p>}
        {D.manuell && <div className="manual row between"><span>{D.tag > FINALE ? 'Das Ergebnis steht fest.' : `Heute ist ${tagName(D, D.tag)}. Du schaltest die Tage selbst weiter.`}</span>{D.tag <= FINALE && <button disabled={busy} onClick={() => aktion('naechsterTag', { von: D.tag })}>{D.tag === FINALE ? 'Ergebnis aufdecken' : 'Nächsten Tag starten'}</button>}</div>}
        <Punktestand D={D} />
        <section className="two">{[0, 1].map(c => { const S = D.schueler.filter(s => s.c === c); return (
          <div className="card" key={c}><h2 className={c ? 'cb' : 'ca'}>Zugang für {D.names[c]}</h2>
            <div className="row" style={{ gap: 18 }}><QR code={D.codes[c]} /><div style={{ flex: '1 1 150px' }}><p className="code">{D.codes[c]}</p><p className="soft" style={{ overflowWrap: 'anywhere' }}>{link(D.codes[c]).replace(/^https?:\/\//, '')}</p></div></div>
            <div className="row"><button className="main" onClick={() => { setPlakat(c); zeige('plakat'); }}>Groß zeigen</button>
              <button onClick={() => navigator.clipboard.writeText(link(D.codes[c])).then(() => showToast('Link kopiert', 'success'), () => showToast('Kopieren ging nicht. Der Link steht neben dem QR-Code.', 'error'))}>Link kopieren</button>
              <button disabled={busy} onClick={zweimal('link' + c, 'Noch einmal tippen: Der alte Link und QR-Code gelten dann nicht mehr.', () => aktion('neuerLink', { c }, 'Neuer Link erstellt. Wer schon angemeldet ist, spielt einfach weiter.'))}>Link erneuern</button></div>
            <div><a className="btn" href={link(D.codes[c])} target="_blank" rel="noopener">Als Schüler testen</a></div>
            <div className="stu"><strong>{S.length} von {D.sizes[c]} beigetreten<br /><small>{D.open[c] ? 'Neue Spitznamen sind möglich' : 'Beitritt geschlossen, bekannte Schüler spielen weiter'}</small></strong><button disabled={busy} onClick={() => aktion('beitritt', { c, offen: !D.open[c] })}>{D.open[c] ? 'Beitritt schließen' : 'Beitritt öffnen'}</button></div>
            <p className="soft">{D.joker[c]} von {FINALE} Jokern für das Finale verdient</p>
            {S.map(s => <div className="stu" key={s.slug}><strong>{s.nick}</strong>{s.symbol ? <button disabled={busy} onClick={() => aktion('symbolWeg', { c, slug: s.slug }, `${s.nick} wählt beim nächsten Einstieg ein neues Symbol`)}>Symbol zurücksetzen</button> : <small>wählt beim nächsten Mal ein neues Symbol</small>}<button disabled={busy} aria-label={`${s.nick} entfernen`} onClick={zweimal('weg' + c + s.slug, `Noch einmal tippen: ${s.nick} und alle Punkte werden gelöscht.`, () => aktion('entfernen', { c, slug: s.slug }))}>Entfernen</button></div>)}
          </div>); })}</section>
        <section className="two"><div className="card"><h2>Die Woche</h2>{D.tage.map((t, d) => (
          <div className={`day ${t.offen ? '' : 'off'}`} key={d}><div><strong>{tagName(D, d)}</strong>{!D.manuell && <><br /><small>{d === FINALE ? 'Finale, ' : ''}{datum(D.termine[d], { day: 'numeric', month: 'numeric' })}</small></>}</div>
            {!t.offen ? <span>noch nicht freigeschaltet</span> : t.verdeckt ? <span>{t.gespielt[0]} und {t.gespielt[1]} haben gespielt</span>
              : <div>{[0, 1].map(c => <div className="bar" key={c}><i style={{ width: `${(t.punkte[c] / top) * 40}%`, background: `var(--${c ? 'b' : 'at'})` }} /><span>{t.punkte[c]}</span><span className="soft">{Math.round(t.anteil[c] * 100)} % dabei</span></div>)}</div>}</div>))}</div>
          <div className="card"><h2>Das saß noch nicht</h2>{D.schwer.length ? D.schwer.map(x => <div key={x.frage}><p>{x.frage}</p><small>{Math.round((x.ok / x.n) * 100)} % richtig · Lösung: {x.loesung}</small></div>) : <p className="soft">Sobald gespielt wurde, stehen hier die schwersten Fragen für deine nächste Stunde.</p>}</div></section>
        <section className="card"><h2>So wird gewertet</h2><ul><li>Jede richtige Antwort bringt 10 Punkte, im Finale 20.</li><li>Für die Klasse zählt der Durchschnitt aller, die mitgespielt haben.</li><li>Dazu kommen täglich bis zu {5 * D.n} Punkte für die Beteiligung.</li><li>Läuft ein Zeitlimit ab, zählen offene Fragen als falsch.</li><li>Machen an einem Tag mindestens 60 % mit, verdient die Klasse einen 50:50-Joker für das Finale.</li></ul></section>
        <div className="row"><button className={D.tag > FINALE ? 'gold' : ''} onClick={() => { setForm({ art: 'runde', start: ausDuell(D, []) }); zeige('formular'); }}>Neue Runde mit diesen Klassen</button>
          <button className="danger" disabled={busy} onClick={zweimal('loeschen', 'Noch einmal tippen: Das Duell, alle Spitznamen und Punkte werden gelöscht.', () => tu(async () => { await ruf2('loeschen', { id: D.id }); setD(null); await ladeListe(); zeige('liste'); }, 'Duell gelöscht'))}>Duell löschen</button></div>
      </main></div>);
  }

  return (
    <div className="kd"><main className="slim">
      <div><button onClick={() => onNavigate('home')}>Startseite</button></div>
      <div><h1>Klassen-Duell</h1><p className="soft">Zwei Klassen sammeln eine Woche lang Punkte, jede wann es ihr passt.</p></div>
      <section className="stage" style={{ paddingTop: 20 }}><Tauziehen diff={0} /></section>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="main big" onClick={neuesDuell}>Neues Duell erstellen</button>
      {liste === null ? <p role="status">Deine Duelle werden geladen …</p> : liste.length > 0 && <section className="card"><h2>Deine Duelle</h2>{liste.map(x => (
        <div className="stu" key={x.id}><strong>{x.names.join(' gegen ')}<br /><small>{thema(x)} · {x.tag < 0 ? `startet am ${datum(x.termine[0], { day: 'numeric', month: 'long' })}` : x.tag > FINALE ? 'beendet' : tagName(x, x.tag)}</small></strong><button disabled={busy} onClick={() => tu(async () => { setD(await ruf2('holen', { id: x.id })); zeige('duell'); })}>Öffnen</button></div>))}</section>}
    </main></div>);
}

function Formular({ art, start, D, supabase, onAbbruch, onSpeichern, showToast }) {
  const [f, setF] = useState(start);
  const [mats, setMats] = useState([]);
  const [liest, setLiest] = useState(false);
  const [ki, setKi] = useState(null);
  const [err, setErr] = useState('');
  const [fragenErr, setFragenErr] = useState(''); // steht bei den Fragen, err unten beim Speichern
  const [busy, setBusy] = useState(false);
  const [listeAuf, setListeAuf] = useState(false);
  const [offen, setOffen] = useState(-1);
  const [quizze, setQuizze] = useState([]);
  const [drueber, setDrueber] = useState(false);
  const abbruch = useRef(null);
  const E = art === 'aendern', restTage = E ? Math.max(0, FINALE - D.tag) : TAGE, brauche = f.n * restTage;
  const set = p => setF(x => ({ ...x, ...p }));
  const frage = (i, p) => setF(x => ({ ...x, qs: x.qs.map((q, j) => (j === i ? { ...q, ...p } : q)) }));

  useEffect(() => { if (art === 'neu') try { localStorage.setItem(ENTWURF, JSON.stringify(f)); } catch { /* egal */ } }, [f]);
  useEffect(() => { supabase.from('saved_quizzes').select('id,title,questions').order('created_at', { ascending: false }).then(({ data }) => setQuizze((data || []).filter(q => Array.isArray(q.questions)))); return () => abbruch.current?.abort(); }, []);

  const stufe = g => setF(x => ({ ...x, grade: g, names: E || art === 'runde' ? x.names : ['a', 'b'].map((b, i) => (!x.names[i] || x.names[i] === x.grade + b ? (/^\d+$/.test(g) ? g + b : '') : x.names[i])) }));
  const dazu = neu => setF(x => { const da = new Set(x.qs.map(q => q.question)); return { ...x, qs: [...x.qs, ...neu.filter(q => frageGueltig(q) && !da.has(q.question) && da.add(q.question)).map(({ question, options, correct, explanation }) => ({ question, options: [...options], correct, explanation: explanation || '' }))] }; });
  const dateien = async l => { if (!l.length || liest || ki) return; setFragenErr(''); setLiest(true); const r = await leseDateien([...l], mats.length); setMats(m => [...m, ...r.neu]); setFragenErr(r.fehler); setLiest(false); };

  const erstelle = async () => {
    setFragenErr('');
    if (!f.subject.trim() || !f.grade.trim()) return setFragenErr('Für KI-Fragen brauche ich zuerst Fach und Klassenstufe.');
    const ersetzen = f.qs.length >= brauche, basis = ersetzen ? [] : f.qs, will = brauche - basis.length, neu = [], B = Math.ceil(will / 5);
    const text = mats.filter(m => m.text).map(m => `### ${m.name}\n${m.text}`).join('\n\n'), bilder = mats.flatMap(m => m.bilder), FENSTER = 30000, JE = 3;
    const da = new Set([...basis, ...(ersetzen ? f.qs : [])].map(q => q.question)), ctl = abbruch.current = new AbortController();
    setKi({ hat: 0, will });
    try {
      for (let b = 0; neu.length < will && b < B + 3; b++) {
        // Lange Texte und viele Bilder werden über die Durchgänge verteilt, damit das ganze Material vorkommt.
        const ab = text.length > FENSTER ? Math.round((text.length - FENSTER) * (B > 1 ? (b % B) / (B - 1) : 0)) : 0;
        const images = bilder.length > JE ? Array.from({ length: JE }, (_, i) => bilder[(b * JE + i) % bilder.length]) : bilder;
        const r = await fetch('/.netlify/functions/generate-quiz', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'duell', count: Math.min(5, will - neu.length), subject: f.subject, level: f.grade, content: f.topic, material: text.slice(ab, ab + FENSTER), images, existingQuestions: [...da] }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Die Fragen konnten nicht erstellt werden.');
        for (const q of d.questions || []) if (neu.length < will && frageGueltig(q) && !da.has(q.question)) { da.add(q.question); neu.push({ question: q.question, options: q.options, correct: q.correct, explanation: q.explanation || '' }); }
        if (neu.length) set({ qs: [...basis, ...neu] });
        setKi({ hat: neu.length, will });
      }
      if (neu.length < will) setFragenErr(`Es sind ${neu.length} von ${will} Fragen geworden.${neu.length ? ' Tippe noch einmal, um den Rest zu erstellen.' : ' Vielleicht ist das Material zu kurz.'}`);
      else showToast('Fertig. Bitte prüfe die Fragen kurz.', 'success');
    } catch (e) { if (e.name !== 'AbortError') setFragenErr(`${e.message} Bitte versuche es noch einmal.${neu.length ? ` ${neu.length} fertige Fragen sind schon da.` : ''}`); }
    setKi(null);
  };
  const speichern = async () => {
    const bad = f.qs.findIndex(q => !frageGueltig(q));
    if (bad >= 0) { setListeAuf(true); setOffen(bad); return setErr(`Frage ${bad + 1} ist noch nicht vollständig: Sie braucht einen Text und vier verschiedene Antworten.`); }
    setErr(''); setBusy(true);
    try { await onSpeichern(f); if (art === 'neu') try { localStorage.removeItem(ENTWURF); } catch { /* egal */ } } catch (e) { setErr(e.message); setBusy(false); }
  };
  const plan = spielplan(f.start || heuteBerlin());
  const mitFragen = !E || restTage > 0;
  const themaFeld = <div><label htmlFor="kd-thema">Thema <span className="soft">(für passende KI-Fragen)</span></label><input id="kd-thema" maxLength={120} value={f.topic} onChange={e => set({ topic: e.target.value })} placeholder="z. B. das Thema der nächsten Arbeit" /></div>;
  const zahlFeld = <div><div className="val"><label htmlFor="kd-n">Fragen pro Quiz</label><output>{f.n}</output></div><input type="range" id="kd-n" min={MIN_FRAGEN} max={MAX_FRAGEN} value={f.n} disabled={!!ki} onChange={e => set({ n: +e.target.value })} /></div>;

  return (
    <div className="kd"><main>
      <div><button onClick={onAbbruch}>Zurück</button></div>
      <h1>{E ? 'Duell bearbeiten' : art === 'runde' ? 'Neue Runde' : 'Neues Duell'}</h1>
      {art === 'runde' && <p className="soft">Links, Spitznamen und Symbole beider Klassen bleiben. Die Punkte beginnen bei null.</p>}
      <section className="card">
        <div><label htmlFor="kd-fach">Fach</label><input id="kd-fach" maxLength={40} value={f.subject} onChange={e => set({ subject: e.target.value })} placeholder="Fach eintippen oder auswählen" /><div className="chips">{FAECHER.map(s => <button key={s} aria-pressed={f.subject === s} onClick={() => set({ subject: s })}>{s}</button>)}</div></div>
        <div><label htmlFor="kd-stufe">Klassenstufe</label><input id="kd-stufe" maxLength={30} value={f.grade} onChange={e => stufe(e.target.value)} placeholder="z. B. 8, Q1 oder Berufsschule" /><div className="chips">{STUFEN.map(s => <button key={s} aria-pressed={f.grade === s} onClick={() => stufe(s)}>{s}</button>)}</div></div>
        {!mitFragen && themaFeld}
      </section>
      {mitFragen && <section className="card"><h2>Fragen: {f.qs.length} von {brauche}</h2>
        {themaFeld}
        <div className={`drop${drueber ? ' over' : ''}`} onDragOver={e => { e.preventDefault(); setDrueber(true); }} onDragLeave={() => setDrueber(false)} onDrop={e => { e.preventDefault(); setDrueber(false); dateien(e.dataTransfer.files); }}>
          <div><h3>Eigenes Material</h3><p className="soft">Lade PDF-Dateien oder Fotos hoch, zum Beispiel ein Arbeitsblatt. Die KI stellt ihre Fragen dann nur daraus. Bitte nichts mit Namen oder Gesichtern von Schülern.</p></div>
          {mats.map((m, i) => <div className="file" key={i}><span><strong>{m.name}</strong><br /><small>{m.info}</small></span><button disabled={!!ki} onClick={() => setMats(x => x.filter((_, j) => j !== i))}>Entfernen</button></div>)}
          {liest ? <p role="status">Datei wird gelesen …</p> : <div><label className="up">PDF oder Fotos auswählen<input type="file" multiple accept="application/pdf,image/*" disabled={!!ki} onChange={e => { dateien(e.target.files); }} /></label></div>}
        </div>
        {zahlFeld}
        <p className="soft">{E ? `Für ${restTage === 1 ? 'den verbleibenden Tag' : `die ${restTage} verbleibenden Tage`} je ${f.n}. Schon gespielte Fragen stehen hier nicht mehr.` : `Für fünf Tage je ${f.n}, das Finale eingeschlossen.`} Sind es weniger, wiederholen sich Fragen.</p>
        {fragenErr && <p className="err" role="alert">{fragenErr}</p>}
        {ki ? <><div className="prog"><i style={{ width: `${Math.max(6, (ki.hat / ki.will) * 100)}%` }} /></div><div className="row"><span role="status">Die KI schreibt Fragen, {ki.hat} von {ki.will} fertig.</span><button onClick={() => abbruch.current.abort()}>Abbrechen</button></div></>
          : <div className="row"><button className="main" disabled={liest} onClick={erstelle}>{f.qs.length >= brauche ? 'Durch neue KI-Fragen ersetzen' : mats.length ? 'Fragen aus dem Material erstellen' : 'Fragen mit KI erstellen'}</button>
            <button onClick={() => { set({ qs: [...f.qs, { question: '', options: ['', '', '', ''], correct: 0, explanation: '' }] }); setListeAuf(true); setOffen(f.qs.length); }}>Eigene Frage</button><button onClick={() => dazu(BEISPIELE)}>Beispielfragen laden</button>{f.qs.length > 0 && <button className="quiet" onClick={() => set({ qs: [] })}>Alle entfernen</button>}</div>}
        {quizze.length > 0 && !ki && <div><label htmlFor="kd-quiz">Oder ein gespeichertes Quiz übernehmen</label><select id="kd-quiz" value="" onChange={e => { const q = quizze.find(x => String(x.id) === e.target.value); if (q) { dazu(q.questions); showToast(`Fragen aus „${q.title}“ übernommen`, 'success'); } }}><option value="">Quiz auswählen</option>{quizze.map(q => <option key={q.id} value={q.id}>{q.title} ({q.questions.length} Fragen)</option>)}</select></div>}
        {f.qs.length > 0 && <div><button aria-expanded={listeAuf} onClick={() => setListeAuf(x => !x)}>{listeAuf ? 'Fragen einklappen' : `${f.qs.length === 1 ? 'Eine Frage' : `${f.qs.length} Fragen`} ansehen und bearbeiten`}</button></div>}
        {listeAuf && f.qs.map((q, i) => <details className="q" key={i} open={offen === i} onToggle={e => { if (e.currentTarget.open) setOffen(i); else if (offen === i) setOffen(-1); }}><summary>{i + 1}. {q.question || 'Neue Frage'}</summary>{offen === i && <div>
          <label htmlFor="kd-q">Frage</label><textarea id="kd-q" maxLength={500} value={q.question} onChange={e => frage(i, { question: e.target.value })} /><span>Antworten, die richtige ist markiert</span>
          {q.options.map((o, j) => <div className="opt" key={j}><input type="radio" name="kd-r" aria-label={`Antwort ${j + 1} ist richtig`} checked={q.correct === j} onChange={() => frage(i, { correct: j })} /><input aria-label={`Antwort ${j + 1}`} maxLength={250} value={o} onChange={e => frage(i, { options: q.options.map((x, k) => (k === j ? e.target.value : x)) })} /></div>)}
          <label htmlFor="kd-e">Erklärung</label><input id="kd-e" maxLength={600} value={q.explanation} onChange={e => frage(i, { explanation: e.target.value })} /><div><button onClick={() => { setOffen(-1); set({ qs: f.qs.filter((_, j) => j !== i) }); }}>Frage löschen</button></div></div>}</details>)}
      </section>}
      <section className="card"><h2>Zeitlimit und Ablauf</h2>
        <div className="two">{!mitFragen && zahlFeld}<div><div className="val"><label htmlFor="kd-t">Zeitlimit pro Quiz</label><output>{minuten(f.time)}</output></div><input type="range" id="kd-t" min={0} max={MAX_MINUTEN} value={f.time} onChange={e => set({ time: +e.target.value })} /></div></div>
        <p className="soft">{E ? (restTage ? 'Änderungen gelten ab dem nächsten Spieltag. Bereits geöffnete Tage bleiben gleich, damit die Wertung fair ist.' : 'In dieser Runde öffnet kein neuer Tag mehr. Fragenzahl und Zeitlimit kannst du für die nächste Runde einstellen.') : 'Gilt für jeden Tag und für das Finale. Läuft die Zeit ab, zählen offene Fragen als falsch.'}</p>
        {!E && <><div><label htmlFor="kd-start">Starttag</label><input id="kd-start" type="date" min={heuteBerlin()} value={f.start} disabled={f.manuell} onChange={e => set({ start: e.target.value })} style={{ maxWidth: 220 }} /></div>
          {!f.manuell && <p className="soft">Gespielt wird von Montag bis Freitag: {plan.slice(0, FINALE).map(t => datum(t, { weekday: 'short', day: 'numeric', month: 'numeric' })).join(', ')}, Finale am {datum(plan[FINALE], { weekday: 'long', day: 'numeric', month: 'numeric' })}. Das Ergebnis steht am {datum(plan[TAGE], { weekday: 'long', day: 'numeric', month: 'numeric' })} fest.</p>}
          <label className="row nowrap" style={{ margin: 0 }}><input type="checkbox" checked={f.manuell} onChange={e => set({ manuell: e.target.checked })} /><span>Tage selbst weiterschalten <span className="soft">(zum Ausprobieren oder bei Ferien und Feiertagen)</span></span></label></>}
      </section>
      <section className="two">{[0, 1].map(c => <div className="card" key={c}><h2 className={c ? 'cb' : 'ca'}>{c ? 'Zweite' : 'Erste'} Klasse</h2>
        <div><label htmlFor={`kd-n${c}`}>Name</label><input id={`kd-n${c}`} maxLength={16} value={f.names[c]} onChange={e => set({ names: f.names.map((x, i) => (i === c ? e.target.value : x)) })} placeholder={c ? 'z. B. 8b' : 'z. B. 8a'} /></div>
        <div><label htmlFor={`kd-s${c}`}>Anzahl Schüler</label><input id={`kd-s${c}`} type="number" inputMode="numeric" min={1} max={60} value={f.sizes[c] || ''} onChange={e => set({ sizes: f.sizes.map((x, i) => (i === c ? +e.target.value : x)) })} /></div></div>)}</section>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row"><button className={E ? 'main' : 'gold big'} disabled={busy || !!ki || liest} onClick={speichern}>{busy ? 'Wird gespeichert …' : E ? 'Speichern' : art === 'runde' ? 'Neue Runde starten' : 'Als Klassen-Duell starten'}</button>{E && <button onClick={onAbbruch}>Abbrechen</button>}</div>
    </main></div>);
}
