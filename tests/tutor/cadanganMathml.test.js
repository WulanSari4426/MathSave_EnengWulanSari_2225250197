// Cadangan browser tanpa MathML (temuan audit S2, 24 November 2026).
// Deteksi lewat kemampuan (mspace diukur), bukan user-agent. Tanpa MathML: pecahan materi/kuis memakai
// teks asli data, rumus Tutor memakai teks linear setara. Dengan MathML: tampilan lama tidak berubah.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { latexKeMathml, mathmlKeTeks } from '../../src/logika/latexKeMathml.js';
import {
  mathmlDidukung, kotakPecahanBertingkat, simpulRumus, teksDenganPecahan, NS_MATHML,
} from '../../src/komponen/rumusMathml.js';
import { isiPesanTutor } from '../../src/komponen/isiTutor.js';

// ---------------------------------------------------------------------------
// DOM tiruan dengan tata letak yang bisa diatur (pecahan uji: mfrac berisi dua mspace 20×20):
//   'mathml'      → pembilang di atas penyebut, satu kolom (browser mendukung pecahan MathML)
//   'tanpa'       → mspace 0px (browser/WebView tanpa MathML)
//   'mspace-saja' → mspace ditata 20×20, tetapi mfrac tidak: kedua kotak berjajar ke samping
//   'tertukar'    → penyebut di atas pembilang (tata letak salah)
//   'tanpa-tata'  → semua 0px (tata letak tidak bisa diukur)
// ---------------------------------------------------------------------------
const NS_HTML = 'http://www.w3.org/1999/xhtml';
const kotak = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
class SimpulTeks {
  constructor(data) { this.nodeType = 3; this.data = String(data); }
  get textContent() { return this.data; }
}
function buatDok(mode) {
  const dok = { pengukuran: 0 };
  class Elemen {
    constructor(tag, ns) {
      this.nodeType = 1; this.tagName = tag; this.namespaceURI = ns;
      this.childNodes = []; this.attributes = {}; this.className = ''; this.style = { cssText: '' }; this.induk = null;
    }
    append(...anak) {
      for (const a of anak) {
        const s = typeof a === 'string' ? new SimpulTeks(a) : a;
        s.induk = this;
        this.childNodes.push(s);
      }
    }
    remove() {
      if (this.induk) this.induk.childNodes = this.induk.childNodes.filter((c) => c !== this);
      this.induk = null;
    }
    setAttribute(nama, nilai) { this.attributes[nama] = String(nilai); }
    getBoundingClientRect() {
      dok.pengukuran += 1;
      if (mode === 'tanpa-tata') return { width: 0, height: 0 };
      if (this.tagName === 'span') return kotak(0, 0, 40, 1);
      if (this.tagName === 'mspace' && mode !== 'tanpa') {
        const ke = this.induk?.childNodes.indexOf(this) ?? 0; // 0 = pembilang, 1 = penyebut
        if (mode === 'mathml') return kotak(100, ke === 0 ? 50 : 72, 20, 20);
        if (mode === 'tertukar') return kotak(100, ke === 0 ? 72 : 50, 20, 20);
        if (mode === 'mspace-saja') return kotak(ke === 0 ? 100 : 120, 50, 20, 20);
      }
      return kotak(0, 0, 0, 0);
    }
    set textContent(nilai) { this.childNodes = [new SimpulTeks(nilai)]; }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
    set innerHTML(_) { throw new Error('innerHTML dilarang'); }
  }
  Object.assign(dok, {
    createElement: (tag) => new Elemen(tag, NS_HTML),
    createElementNS: (ns, tag) => new Elemen(tag, ns),
    createTextNode: (d) => new SimpulTeks(d),
  });
  dok.body = dok.createElement('body');
  return dok;
}
function* semuaElemen(e) {
  yield e;
  for (const c of e.childNodes ?? []) if (c.nodeType === 1) yield* semuaElemen(c);
}
const cari = (akar, tag) => [...semuaElemen(akar)].filter((e) => e.tagName === tag);
const teksSimpul = (daftar) => daftar.map((s) => (s.nodeType === 3 ? s.data : s.textContent)).join('');

describe('deteksi dukungan MathML (kemampuan, bukan user-agent)', () => {
  test('pecahan uji bertingkat → didukung; MathML tidak dikenal → tidak didukung', () => {
    expect(mathmlDidukung(buatDok('mathml'))).toBe(true);
    expect(mathmlDidukung(buatDok('tanpa'))).toBe(false);
  });

  test('MathML sebagian: mspace ditata tetapi mfrac tidak bertingkat → tidak didukung (fallback dipakai)', () => {
    expect(mathmlDidukung(buatDok('mspace-saja'))).toBe(false);
    expect(mathmlDidukung(buatDok('tertukar'))).toBe(false);
    const dok = buatDok('mspace-saja');
    expect(teksSimpul(teksDenganPecahan('t = 8/12', dok))).toBe('t = 8/12');
    expect(cari(isiPesanTutor('$t = \\frac{8}{12}$', dok), 'math')).toHaveLength(0);
  });

  test('pecahan uji yang diukur adalah mfrac berisi dua mspace di dalam math', () => {
    const dok = buatDok('mathml');
    const dibuat = [];
    const asli = dok.createElementNS;
    dok.createElementNS = (ns, tag) => { const e = asli(ns, tag); dibuat.push(e); return e; };
    mathmlDidukung(dok);
    const [math] = dibuat.filter((e) => e.tagName === 'math');
    const [frac] = math.childNodes;
    expect(frac.tagName).toBe('mfrac');
    expect(frac.childNodes.map((c) => [c.tagName, c.attributes.width, c.attributes.height]))
      .toEqual([['mspace', '20px', '20px'], ['mspace', '20px', '20px']]);
  });

  test('kotakPecahanBertingkat: hanya pembilang di atas penyebut dalam satu kolom yang lolos', () => {
    expect(kotakPecahanBertingkat(kotak(0, 0, 20, 20), kotak(0, 22, 20, 20))).toBe(true);
    expect(kotakPecahanBertingkat(kotak(2, 0, 20, 20), kotak(0, 21, 20, 20))).toBe(true); // geser kecil, toleransi 1px
    expect(kotakPecahanBertingkat(kotak(0, 0, 20, 20), kotak(20, 0, 20, 20))).toBe(false); // berjajar
    expect(kotakPecahanBertingkat(kotak(0, 22, 20, 20), kotak(0, 0, 20, 20))).toBe(false); // tertukar
    expect(kotakPecahanBertingkat(kotak(0, 0, 20, 20), kotak(0, 10, 20, 20))).toBe(false); // bertumpuk
    expect(kotakPecahanBertingkat(kotak(0, 0, 0, 0), kotak(0, 0, 0, 0))).toBe(false);     // tidak ditata
    expect(kotakPecahanBertingkat(kotak(0, 0, 20, 0), kotak(0, 5, 20, 0))).toBe(false);   // tinggi mspace diabaikan
  });

  test('tata letak tidak bisa diukur atau tanpa body → dianggap didukung (perilaku lama tetap)', () => {
    expect(mathmlDidukung(buatDok('tanpa-tata'))).toBe(true);
    const tanpaBody = buatDok('tanpa');
    tanpaBody.body = null;
    expect(mathmlDidukung(tanpaBody)).toBe(true);
    expect(mathmlDidukung(undefined)).toBe(true);
  });

  test('elemen uji dihapus lagi, tersembunyi, dan hasil disimpan per dokumen (diukur sekali)', () => {
    const dok = buatDok('tanpa');
    mathmlDidukung(dok);
    expect(dok.body.childNodes).toHaveLength(0);
    const sekali = dok.pengukuran;
    mathmlDidukung(dok);
    teksDenganPecahan('t = 8/12', dok);
    expect(dok.pengukuran).toBe(sekali);
  });

  test('kode tidak memakai user-agent, innerHTML, eval, atau new Function', () => {
    for (const berkas of ['src/komponen/rumusMathml.js', 'src/logika/latexKeMathml.js', 'src/komponen/isiTutor.js']) {
      const kode = readFileSync(berkas, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(kode, berkas).not.toMatch(/userAgent|navigator\.|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
    }
  });
});

describe('materi, latihan, kuis, simulasi: pecahan di teks', () => {
  test('tanpa MathML: teks asli data apa adanya (8/12 tidak menjadi 812)', () => {
    const dok = buatDok('tanpa');
    for (const teks of ['t = 8/12', 'B = M × (p/100) × t', 'p = (B × 100)/(M × t)', '73 hari = 73/365 = 1/5 tahun']) {
      const simpul = teksDenganPecahan(teks, dok);
      expect(teksSimpul(simpul)).toBe(teks);
      expect(simpul.every((s) => s.nodeType === 3)).toBe(true);
    }
  });

  test('dengan MathML: tetap span.pecahan-sebaris > math > mfrac seperti sebelumnya', () => {
    const simpul = teksDenganPecahan('B = M × (p/100) × t', buatDok('mathml'));
    expect(simpul.map((s) => (s.nodeType === 3 ? s.data : `[${s.className}]`))).toEqual(['B = M × (', '[pecahan-sebaris]', ') × t']);
    const [frac] = cari(simpul[1], 'mfrac');
    expect(frac.childNodes.map((c) => c.textContent)).toEqual(['p', '100']);
  });

  test('teks tanpa pecahan tidak memicu pengukuran', () => {
    const dok = buatDok('tanpa');
    expect(teksSimpul(teksDenganPecahan('Kecepatan 60 km/jam', dok))).toBe('Kecepatan 60 km/jam');
    expect(dok.pengukuran).toBe(0);
  });
});

describe('teks linear rumus (mathmlKeTeks): urutan hitung tidak berubah', () => {
  test.each([
    ['B = M \\times \\frac{p}{100} \\times t', 'B = M × p/100 × t'],
    ['B = 1.000.000 \\times \\frac{10}{100} \\times 2', 'B = 1.000.000 × 10/100 × 2'],
    ['p = \\frac{B \\times 100}{M \\times t}', 'p = (B × 100)/(M × t)'],
    ['M = \\frac{90.000}{\\frac{8}{100} \\times \\frac{9}{12}}', 'M = 90.000/(8/100 × 9/12)'],
    ['12 \\div \\frac{6}{2}', '12 ÷ (6/2)'],
    ['\\left(\\frac{3}{4}\\right)^{2}', '(3/4)^2'],
    ['\\frac{3}{4^{2}}', '3/(4^2)'],
    ['2^{\\frac{1}{2}}', '2^(1/2)'],
    ['A = M \\times (1 + \\frac{p}{100})^{t}', 'A = M × (1 + p/100)^t'],
    ['(2 + \\frac{1}{2}) \\times 4', '(2 + 1/2) × 4'],
    ['x\\frac{1}{2}', 'x(1/2)'],
    ['\\frac{1}{2}x', '(1/2)x'],
    ['\\sqrt{16} = 4', '√(16) = 4'],
    ['L = \\pi \\times r^{2} = 154 \\text{ cm}^{2}', 'L = π × r^2 = 154 cm^2'],
    ['x_{1} + x_{2} \\le 10', 'x_1 + x_2 ≤ 10'],
    ['\\text{Rp}1.000.000 \\times 10\\%', 'Rp1.000.000 × 10%'],
    ['B = 5 \\\\ A = M + B', 'B = 5\nA = M + B'],
  ])('%s → %s', (tex, harapan) => {
    expect(mathmlKeTeks(latexKeMathml(tex))).toBe(harapan);
  });

  test('pohon kosong atau tidak sah → teks kosong, tanpa galat', () => {
    expect(mathmlKeTeks(null)).toBe('');
    expect(mathmlKeTeks({ tag: 'math', anak: [] })).toBe('');
  });
});

describe('Tutor AI: rumus', () => {
  const jawaban = 'Rumusnya $p = \\frac{B \\times 100}{M \\times t}$.\n\n$$B = 1.000.000 \\times \\frac{10}{100} \\times 2 \\\\ B = 200.000$$\n\nSuku bunga ditulis p/100.';

  test('tanpa MathML: tidak ada elemen math; teks linear setara dan baris rumus dipisah <br>', () => {
    const akar = isiPesanTutor(jawaban, buatDok('tanpa'));
    expect(cari(akar, 'math')).toHaveLength(0);
    expect(akar.textContent).toContain('p = (B × 100)/(M × t)');
    expect(akar.textContent).toContain('B = 1.000.000 × 10/100 × 2');
    expect(akar.textContent).toContain('Suku bunga ditulis p/100.');
    const [blok] = cari(akar, 'div').filter((d) => d.className === 'tutor-rumus');
    expect(blok.childNodes.map((c) => (c.nodeType === 3 ? c.data : `<${c.tagName}>`))).toEqual(['B = 1.000.000 × 10/100 × 2', '<br>', 'B = 200.000']);
    expect(akar.textContent).not.toMatch(/\\frac|\\times|\$/);
  });

  test('dengan MathML: tetap elemen math bernamespace MathML dengan mfrac', () => {
    const akar = isiPesanTutor(jawaban, buatDok('mathml'));
    const math = cari(akar, 'math');
    expect(math.length).toBe(3);
    expect(math.every((m) => m.namespaceURI === NS_MATHML)).toBe(true);
    expect(cari(akar, 'mfrac').map((f) => f.childNodes.map((c) => c.textContent).join('|')))
      .toEqual(['B×100|M×t', '10|100', 'p|100']);
  });

  test('simpulRumus selalu mengembalikan daftar simpul', () => {
    const pohon = latexKeMathml('t = \\frac{8}{12}');
    expect(simpulRumus(buatDok('mathml'), pohon).map((s) => s.tagName)).toEqual(['math']);
    expect(teksSimpul(simpulRumus(buatDok('tanpa'), pohon))).toBe('t = 8/12');
  });
});
