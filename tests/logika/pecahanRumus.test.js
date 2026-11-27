// Pecahan bertingkat di tampilan rumus: konversi garis miring → \frac, pengecualian teks biasa,
// dan penerapannya di materi, latihan/kuis (pembahasan, opsi, pesan), simulasi, dan Tutor AI.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { cariPecahan, uraiPecahanTeks, garisMiringKeFrac } from '../../src/logika/pecahanRumus.js';
import { latexKeMathml } from '../../src/logika/latexKeMathml.js';
import { teksDenganPecahan, NS_MATHML } from '../../src/komponen/rumusMathml.js';
import { isiPesanTutor } from '../../src/komponen/isiTutor.js';
import { MATERI } from '../../src/data/materi.js';
import { hitungSimulasi } from '../../src/logika/simulasi.js';

/** Bentuk ringkas hasil urai: teks apa adanya, pecahan sebagai ⟦tex⟧. */
const ringkas = (teks) => uraiPecahanTeks(teks).map((b) => (b.jenis === 'teks' ? b.teks : `⟦${b.tex}⟧`)).join('');
/** Gabungan teks + bentuk asli pecahan harus sama persis dengan masukan (isi tidak berubah). */
const gabungAsli = (teks) => uraiPecahanTeks(teks).map((b) => (b.jenis === 'teks' ? b.teks : b.asli)).join('');

describe('konversi pecahan di teks rumus', () => {
  test.each([
    ['p/100', '⟦\\frac{p}{100}⟧'],
    ['B/(M × p)', '⟦\\frac{B}{M \\times p}⟧'],
    ['8/12', '⟦\\frac{8}{12}⟧'],
    ['1/2', '⟦\\frac{1}{2}⟧'],
    ['B = M × (p/100) × t', 'B = M × (⟦\\frac{p}{100}⟧) × t'],
    ['t = 8/12 tahun', 't = ⟦\\frac{8}{12}⟧ tahun'],
    ['B = 2.000.000 × (6/100) × (8/12)', 'B = 2.000.000 × (⟦\\frac{6}{100}⟧) × (⟦\\frac{8}{12}⟧)'],
    ['73 hari = 73/365 = 1/5 tahun', '73 hari = ⟦\\frac{73}{365}⟧ = ⟦\\frac{1}{5}⟧ tahun'],
    ['p = (B × 100)/(M × t)', 'p = ⟦\\frac{B \\times 100}{M \\times t}⟧'],
    ['M = B ÷ ((p/100) × t)', 'M = B ÷ ((⟦\\frac{p}{100}⟧) × t)'],
    ['B/((p/100) × t)', '⟦\\frac{B}{(\\frac{p}{100}) \\times t}⟧'],
    ['t = 0,5/1', 't = ⟦\\frac{0,5}{1}⟧'],
    ['Ingat, suku bunga 5% ditulis p/100 = 5/100 di dalam rumus.', 'Ingat, suku bunga 5% ditulis ⟦\\frac{p}{100}⟧ = ⟦\\frac{5}{100}⟧ di dalam rumus.'],
  ])('%s', (masukan, harapan) => {
    expect(ringkas(masukan)).toBe(harapan);
    expect(gabungAsli(masukan)).toBe(masukan);
  });

  test('setiap pecahan hasil konversi dirender sebagai mfrac oleh latexKeMathml', () => {
    for (const t of ['p/100', 'B/(M × p)', '8/12', '1/2', 'p = (B × 100)/(M × t)', 'B/((p/100) × t)']) {
      for (const b of uraiPecahanTeks(t).filter((x) => x.jenis === 'pecahan')) {
        expect(JSON.stringify(latexKeMathml(b.tex)), `${t}: ${b.tex}`).toContain('"tag":"mfrac"');
      }
    }
  });

  test('× dan ÷ di pembilang/penyebut tampil sebagai operator, bukan huruf', () => {
    const json = JSON.stringify(latexKeMathml(uraiPecahanTeks('B/(M × p)')[0].tex));
    expect(json).toContain('{"tag":"mo","teks":"×"}');
    expect(json).not.toContain('{"tag":"mi","teks":"×"}');
  });
});

describe('pengecualian: teks biasa tidak diubah', () => {
  test.each([
    'Kecepatan 60 km/jam',
    'Tanggal 12/11/2026',
    'Soal 2 · 5/6',
    'Soal 5/6',
    'nomor 3/10',
    'Langkah 2/4',
    'dan/atau',
    'https://openrouter.ai/settings/credits',
    'Rp200.000/bulan',
    'gravitasi 9,8 m/s²',
    '1/2/3',
    'Layar 3 dari 7',
    'tanpa garis miring sama sekali',
    '/100',
    'p/',
  ])('%s', (teks) => {
    expect(cariPecahan(teks)).toEqual([]);
    expect(uraiPecahanTeks(teks)).toEqual(teks ? [{ jenis: 'teks', teks }] : []);
  });
});

// Regresi audit S1 (23 November 2026): pecahan setelah operator pembagian atau pangkat tidak dikonversi,
// karena garis pecahan mengubah urutan hitung (12 ÷ 6/2 = 1, bukan 4; 2^3/4 = 2, bukan 2 pangkat 3/4).
describe('pecahan setelah ÷, /, \\div, atau ^ tidak dikonversi (makna tidak berubah)', () => {
  test.each([
    '12 ÷ 6/2',
    '12÷6/2',
    'B = A ÷ 2/3',
    '12 / 6/2',
    '2^3/4',
    '2^ 3/4',
    'x^2/4',
    '2^(3)/4',
    'M = B ÷ p/100',
  ])('teks biasa: %s', (teks) => {
    expect(cariPecahan(teks)).toEqual([]);
    expect(uraiPecahanTeks(teks)).toEqual([{ jenis: 'teks', teks }]);
  });

  test.each([
    '12 \\div 6/2',
    '12 ÷ 6/2',
    '2^3/4',
    'x^2/4',
  ])('rumus Tutor (TeX): %s', (tex) => {
    expect(garisMiringKeFrac(tex)).toBe(tex);
  });

  // Pangkat tepat setelah penyebut: 3/4^2 = 3 ÷ 16, bukan (3/4)².
  test.each([
    '3/4^2',
    '3/4 ^ 2',
    '3/4^{2}',
    'p/100^2',
    '(B × 100)/(M × t)^2',
    'x = 3/4^2 + 1',
  ])('pangkat setelah penyebut, teks biasa: %s', (teks) => {
    expect(cariPecahan(teks)).toEqual([]);
    expect(uraiPecahanTeks(teks)).toEqual([{ jenis: 'teks', teks }]);
  });

  test.each([
    '3/4^2',
    '3/4 ^ 2',
    '3/4^{2}',
  ])('pangkat setelah penyebut, rumus Tutor (TeX): %s', (tex) => {
    expect(garisMiringKeFrac(tex)).toBe(tex);
  });

  test('pecahan tanpa pangkat setelah penyebut tetap dikonversi', () => {
    expect(ringkas('3/4 + 2')).toBe('⟦\\frac{3}{4}⟧ + 2');
    expect(ringkas('3/4 × 2^2')).toBe('⟦\\frac{3}{4}⟧ × 2^2');
    expect(ringkas('(3/4)^2')).toBe('(⟦\\frac{3}{4}⟧)^2');
    expect(garisMiringKeFrac('3/4 + 2')).toBe('\\frac{3}{4} + 2');
  });

  test('pecahan aman di sekitarnya tetap dikonversi', () => {
    // Kurung membuat pengelompokan eksplisit, jadi isinya aman dikonversi.
    expect(ringkas('12 ÷ (6/2)')).toBe('12 ÷ (⟦\\frac{6}{2}⟧)');
    expect(ringkas('2^(3/4)')).toBe('2^(⟦\\frac{3}{4}⟧)');
    // × sebelum pembilang tidak mengubah nilai: a × b/c = (a × b)/c.
    expect(ringkas('2 × 3/4')).toBe('2 × ⟦\\frac{3}{4}⟧');
    // Pecahan pertama sebelum ÷ tetap dikonversi; yang tepat setelah ÷ tidak.
    expect(ringkas('1/2 ÷ 3/4')).toBe('⟦\\frac{1}{2}⟧ ÷ 3/4');
    expect(ringkas('2^3 + 1/4')).toBe('2^3 + ⟦\\frac{1}{4}⟧');
    expect(garisMiringKeFrac('B = 1.000.000 \\times 6/100 \\div 2')).toBe('B = 1.000.000 \\times \\frac{6}{100} \\div 2');
    expect(garisMiringKeFrac('M = B \\div (6/100)')).toBe('M = B \\div (\\frac{6}{100})');
  });
});

describe('rumus LaTeX Tutor AI', () => {
  test('pecahan garis miring di dalam $…$ menjadi \\frac; \\frac yang sudah ada tidak berubah', () => {
    expect(garisMiringKeFrac('B = 1.000.000 \\times 6/100')).toBe('B = 1.000.000 \\times \\frac{6}{100}');
    expect(garisMiringKeFrac('p/100')).toBe('\\frac{p}{100}');
    expect(garisMiringKeFrac('t = \\frac{8}{12}')).toBe('t = \\frac{8}{12}');
    expect(garisMiringKeFrac('B = M \\times \\frac{p}{100} \\times t')).toBe('B = M \\times \\frac{p}{100} \\times t');
    expect(garisMiringKeFrac('10\\% = 10/100')).toBe('10\\% = \\frac{10}{100}');
  });
  test('isi \\text{…} dilindungi', () => {
    expect(garisMiringKeFrac('\\text{km/jam} = 5/2')).toBe('\\text{km/jam} = \\frac{5}{2}');
  });
});

// ---------------------------------------------------------------------------
// Data nyata: konversi tidak mengubah isi, dan setiap pecahan dapat dirender.
// ---------------------------------------------------------------------------
function* semuaString(nilai) {
  if (typeof nilai === 'string') yield nilai;
  else if (Array.isArray(nilai)) for (const v of nilai) yield* semuaString(v);
  else if (nilai && typeof nilai === 'object') for (const v of Object.values(nilai)) yield* semuaString(v);
}
const stringSeed = () => [...readFileSync('supabase/seed/soal.sql', 'utf8').matchAll(/"((?:[^"\\]|\\.)*)"/g)]
  .map((m) => JSON.parse(`"${m[1]}"`)).filter((s) => s.includes('/'));

describe('data materi, bank soal, dan simulasi', () => {
  const sumber = {
    materi: [...semuaString(MATERI)].filter((s) => s.includes('/')),
    'bank soal (pembahasan, petunjuk, opsi, pesan)': stringSeed(),
    simulasi: hitungSimulasi({ modal: 2000000, sukuBunga: 6, lama: 8, satuan: 'bulan' }).rumus,
  };
  test.each(Object.keys(sumber))('%s: teks di luar pecahan tidak berubah dan setiap pecahan dirender', (nama) => {
    expect(sumber[nama].length).toBeGreaterThan(0);
    for (const s of sumber[nama]) {
      expect(gabungAsli(s)).toBe(s);
      for (const b of uraiPecahanTeks(s).filter((x) => x.jenis === 'pecahan')) {
        expect(latexKeMathml(b.tex), `${s} → ${b.tex}`).not.toBeNull();
      }
    }
  });
  test('rumus utama di materi, bank soal, dan simulasi tidak lagi tampil dengan "p/100"', () => {
    const semua = [...sumber.materi, ...sumber['bank soal (pembahasan, petunjuk, opsi, pesan)'], ...sumber.simulasi];
    const masihMiring = semua.filter((s) => /\bp\/100\b|\(\d+\/\d+\)/.test(
      uraiPecahanTeks(s).filter((b) => b.jenis === 'teks').map((b) => b.teks).join('|'),
    ));
    expect(masihMiring).toEqual([]);
  });
  test('simulasi: rumus tersubstitusi memakai pecahan bertingkat', () => {
    expect(sumber.simulasi.map(ringkas).slice(0, 2)).toEqual([
      'B = M × (⟦\\frac{p}{100}⟧) × t',
      expect.stringContaining('(⟦\\frac{6}{100}⟧)'),
    ]);
  });
});

// ---------------------------------------------------------------------------
// DOM: tanpa innerHTML, hanya MathML yang aman.
// ---------------------------------------------------------------------------
const NS_HTML = 'http://www.w3.org/1999/xhtml';
class SimpulTeks {
  constructor(data) { this.nodeType = 3; this.data = String(data); }
  get textContent() { return this.data; }
}
class Elemen {
  constructor(tag, ns) {
    this.nodeType = 1; this.tagName = tag; this.namespaceURI = ns;
    this.childNodes = []; this.attributes = {}; this.className = '';
  }
  append(...anak) { for (const a of anak) this.childNodes.push(typeof a === 'string' ? new SimpulTeks(a) : a); }
  setAttribute(nama, nilai) { this.attributes[nama] = String(nilai); }
  set textContent(nilai) { this.childNodes = [new SimpulTeks(nilai)]; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set innerHTML(_) { throw new Error('innerHTML dilarang'); }
}
const dok = {
  createElement: (tag) => new Elemen(tag, NS_HTML),
  createElementNS: (ns, tag) => new Elemen(tag, ns),
  createTextNode: (d) => new SimpulTeks(d),
};
function* semuaElemen(e) {
  yield e;
  for (const c of e.childNodes) if (c.nodeType === 1) yield* semuaElemen(c);
}
const cari = (akar, tag) => [...semuaElemen(akar)].filter((e) => e.tagName === tag);

describe('tampilan DOM', () => {
  test('teksDenganPecahan: teks tetap simpul teks, pecahan menjadi span.pecahan-sebaris > math > mfrac', () => {
    const simpul = teksDenganPecahan('B = M × (p/100) × t', dok);
    expect(simpul.map((s) => (s.nodeType === 3 ? s.data : `[${s.className}]`))).toEqual(['B = M × (', '[pecahan-sebaris]', ') × t']);
    const [mathEl] = simpul[1].childNodes;
    expect(mathEl.tagName).toBe('math');
    expect(mathEl.namespaceURI).toBe(NS_MATHML);
    const [frac] = cari(mathEl, 'mfrac');
    expect(frac.childNodes.map((c) => c.textContent)).toEqual(['p', '100']);
  });
  test('teks biasa menghasilkan satu simpul teks yang sama', () => {
    expect(teksDenganPecahan('Kecepatan 60 km/jam', dok).map((s) => s.data)).toEqual(['Kecepatan 60 km/jam']);
  });
  test('Tutor AI: \\frac tetap mfrac; "6/100" di dalam $…$ dan "p/100" di teks biasa juga mfrac; km/jam tetap teks', () => {
    const akar = isiPesanTutor('Rumus $t = \\frac{8}{12}$ tahun.\n\n$$B = 1.000.000 \\times 6/100$$\n\nSuku bunga ditulis p/100. Kecepatan 60 km/jam.', dok);
    const pecahan = cari(akar, 'mfrac').map((f) => f.childNodes.map((c) => c.textContent).join('|'));
    expect(pecahan).toEqual(['8|12', '6|100', 'p|100']);
    expect(akar.textContent).toContain('Kecepatan 60 km/jam.');
  });
  test('kode tampilan pecahan tidak memakai innerHTML, eval, atau new Function', () => {
    for (const berkas of ['src/logika/pecahanRumus.js', 'src/komponen/rumusMathml.js', 'src/komponen/blokMateri.js']) {
      const kode = readFileSync(berkas, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(kode, berkas).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
    }
  });
  test('halaman memakai teksRumus untuk pembahasan, opsi, pesan, petunjuk, dan rumus', () => {
    const blok = readFileSync('src/komponen/blokMateri.js', 'utf8');
    expect(blok).toMatch(/export function kotakRumus[\s\S]*?teksRumus\('p', b\)/);
    expect(blok).toMatch(/export function blokLangkah[\s\S]*?teksRumus\('p', b\)/);
    const kuis = readFileSync('src/halaman/kuis.js', 'utf8');
    expect(kuis.match(/teksRumus\('span', o\.teks, \{ className: 'opsi-teks' \}\)/g)).toHaveLength(2);
    expect(kuis).toMatch(/teksRumus\('span', r\.pesan/);
    const latihan = readFileSync('src/halaman/latihan.js', 'utf8');
    expect(latihan).toMatch(/teksRumus\('p', hasil\.data\.teks/);
    expect(latihan).toMatch(/teksRumus\('span', teks\)/);
    expect(readFileSync('src/halaman/subbab.js', 'utf8')).toMatch(/soal\.pembahasan\.map\(\(b\) => teksRumus\('p', b\)\)/);
  });
  test('layar 360 px: pecahan inline tidak melebihi lebar dan tidak dipecah di tengah', () => {
    const css = readFileSync('src/gaya/utama.css', 'utf8');
    const aturan = css.slice(css.indexOf('.pecahan-sebaris {'), css.indexOf('.keterangan {'));
    expect(aturan).toMatch(/max-width: 100%/);
    expect(aturan).toMatch(/white-space: nowrap/);
    expect(aturan).toMatch(/math-style: normal/);
  });
});
