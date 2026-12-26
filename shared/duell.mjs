// Klassen-Duell: Regeln und Listen, die Server und Oberfläche gemeinsam nutzen.
export const TAGE = 5;            // vier Quiztage und das Finale
export const FINALE = 4;
export const MIN_FRAGEN = 3;
export const MAX_FRAGEN = 15;
export const MAX_MINUTEN = 20;
export const JOKER_AB = 0.6;      // Beteiligung, ab der eine Klasse einen Joker verdient

export const ADJEKTIVE = ['Blauer', 'Roter', 'Grüner', 'Schneller', 'Schlauer', 'Mutiger', 'Flinker', 'Wilder', 'Ruhiger', 'Goldener', 'Silberner', 'Fröhlicher'];
export const TIERE = ['Fuchs', 'Bär', 'Wolf', 'Luchs', 'Dachs', 'Adler', 'Otter', 'Hai', 'Igel', 'Panda', 'Falke', 'Delfin', 'Tiger', 'Rabe', 'Biber'];
export const SYMBOLE = [['🐧', 'Pinguin'], ['🚀', 'Rakete'], ['🍕', 'Pizza'], ['⚽', 'Fußball'], ['🌵', 'Kaktus'], ['🎸', 'Gitarre'], ['🐙', 'Krake'], ['🍓', 'Erdbeere'], ['⛄', 'Schneemann'], ['🚲', 'Fahrrad'], ['🌈', 'Regenbogen'], ['🔑', 'Schlüssel']];
export const WOERTER = ['FUCHS', 'ADLER', 'KOMET', 'LUCHS', 'ANKER', 'TIGER', 'VULKAN', 'ORKAN', 'KOMPASS', 'PLANET', 'FALKE', 'GIPFEL', 'KRISTALL', 'MAGNET', 'RAKETE', 'DELFIN', 'KAKTUS', 'PANDA', 'LAGUNE', 'SAFARI'];

export const istSpitzname = s => {
  const [a, t, rest] = String(s).split(' ');
  return rest === undefined && ADJEKTIVE.includes(a) && TIERE.includes(t);
};
export const normCode = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9ÄÖÜ]/g, '');

// ── Kalender: gespielt wird an Werktagen ─────────────────────────────────────
export const heuteBerlin = (jetzt = Date.now()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(jetzt);
const plusTage = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const wochentag = iso => new Date(iso + 'T12:00:00Z').getUTCDay();
export function werktagAb(iso) { while ([0, 6].includes(wochentag(iso))) iso = plusTage(iso, 1); return iso; }
// Fünf Spieltage und der Werktag danach, an dem das Ergebnis aufgedeckt wird.
export function spielplan(start) {
  const out = [werktagAb(start)];
  while (out.length < TAGE + 1) out.push(werktagAb(plusTage(out[out.length - 1], 1)));
  return out;
}
// -1 = noch nicht gestartet, 0 bis 4 = Spieltag, 5 = Ergebnis steht fest
export const aktuellerTag = (duell, jetzt = Date.now()) =>
  duell.manuell ? duell.tag : duell.termine.filter(t => t <= heuteBerlin(jetzt)).length - 1;

export function frageGueltig(q) {
  return !!q && typeof q.question === 'string' && !!q.question.trim()
    && Array.isArray(q.options) && q.options.length === 4
    && q.options.every(o => typeof o === 'string' && o.trim())
    && new Set(q.options.map(o => o.trim())).size === 4
    && Number.isInteger(q.correct) && q.correct >= 0 && q.correct < 4;
}
