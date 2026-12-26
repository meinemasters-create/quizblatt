// Liest PDF-Dateien und Fotos im Browser: Text aus PDFs, Scans und Fotos als verkleinertes JPEG.
const MAX_SEITEN = 40, MAX_BILDSEITEN = 12, KANTE = 1400;

const jpeg = c => c.toDataURL('image/jpeg', 0.8).split(',')[1];
async function foto(datei) {
  const m = await createImageBitmap(datei), k = Math.min(1, KANTE / Math.max(m.width, m.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(m.width * k)); c.height = Math.max(1, Math.round(m.height * k));
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(m, 0, 0, c.width, c.height); m.close();
  return jpeg(c);
}
async function pdf(datei) {
  const lib = await import('pdfjs-dist/build/pdf.js');
  const { default: worker } = await import('pdfjs-dist/build/pdf.worker.min.js?url');
  const api = lib.getDocument ? lib : lib.default;
  api.GlobalWorkerOptions.workerSrc = worker;
  const task = api.getDocument({ data: new Uint8Array(await datei.arrayBuffer()), isEvalSupported: false });
  try {
    const doc = await task.promise, seiten = Math.min(doc.numPages, MAX_SEITEN), bilder = []; let text = '', offen = 0;
    for (let i = 1; i <= seiten; i++) {
      const s = await doc.getPage(i), t = (await s.getTextContent()).items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('').trim();
      if (t.length >= 40) { text += `\n\n[Seite ${i}]\n${t}`; continue; }
      if (!(await s.getOperatorList()).fnArray.length) continue; // leere Seite
      if (bilder.length >= MAX_BILDSEITEN) { offen++; continue; }
      const v0 = s.getViewport({ scale: 1 }), v = s.getViewport({ scale: KANTE / Math.max(v0.width, v0.height) }), c = document.createElement('canvas');
      c.width = Math.round(v.width); c.height = Math.round(v.height);
      await s.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; bilder.push(jpeg(c));
    }
    const info = `PDF, ${doc.numPages} ${doc.numPages === 1 ? 'Seite' : 'Seiten'}${doc.numPages > MAX_SEITEN ? `, nur die ersten ${MAX_SEITEN} gelesen` : ''}${bilder.length ? `, davon ${bilder.length} als Bild` : ''}${offen ? `, ${offen} nicht gelesen` : ''}`;
    return { text: text.trim(), bilder, info };
  } finally { task.destroy(); }
}
// Liefert { neu: [{name, info, text, bilder}], fehler: 'Text' }
export async function leseDateien(dateien, vorhanden) {
  const neu = [], fehler = [];
  for (const f of dateien) {
    const istPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name), istBild = f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name);
    if (vorhanden + neu.length >= 10) { fehler.push(`${f.name}: Mehr als 10 Dateien gehen nicht.`); continue; }
    if (!istPdf && !istBild) { fehler.push(`${f.name}: Nur PDF-Dateien und Fotos gehen.`); continue; }
    if (f.size > 20 * 1024 * 1024) { fehler.push(`${f.name}: Die Datei ist größer als 20 MB.`); continue; }
    try {
      if (istBild) neu.push({ name: f.name, info: 'Foto', text: '', bilder: [await foto(f)] });
      else { const r = await pdf(f); if (r.text || r.bilder.length) neu.push({ name: f.name, ...r }); else fehler.push(`${f.name}: Darin war kein lesbarer Inhalt.`); }
    } catch (e) {
      fehler.push(`${f.name}: ${e?.name === 'PasswordException' ? 'Das PDF ist mit einem Passwort geschützt.' : istBild ? 'Dieses Bildformat kann hier nicht gelesen werden. Bitte als JPG oder PNG speichern.' : 'Die Datei konnte nicht gelesen werden.'}`);
    }
  }
  return { neu, fehler: fehler.join(' ') };
}
