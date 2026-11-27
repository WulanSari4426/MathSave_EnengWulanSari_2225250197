/**
 * Pembangun DOM MathML bersama (Tutor AI, materi, latihan, kuis, simulasi).
 *
 * KEAMANAN: tidak ada innerHTML/outerHTML/insertAdjacentHTML. Hanya tag dari TAG_MATHML yang dibuat,
 * teks lewat textContent/createTextNode, dan atribut hanya display="block" serta width (pola em).
 *
 * CADANGAN TANPA MATHML (temuan audit S2): browser/WebView yang tidak mengenal MathML menampilkan
 * <mfrac>8 12</mfrac> sebagai "812". Dukungan diperiksa lewat kemampuan, BUKAN user-agent: sebuah pecahan
 * uji <mfrac> berisi dua <mspace> diukur, dan harus benar-benar bertingkat (pembilang di atas penyebut,
 * sejajar mendatar). Mengenali <mspace> saja tidak cukup. Jika tidak didukung, pecahan di teks memakai
 * teks aslinya (8/12) dan rumus Tutor memakai teks linear dari mathmlKeTeks.
 */
import { latexKeMathml, mathmlKeTeks, TAG_MATHML } from '../logika/latexKeMathml.js';
import { uraiPecahanTeks } from '../logika/pecahanRumus.js';

export const NS_MATHML = 'http://www.w3.org/1998/Math/MathML';
const TAG_MATHML_SET = new Set(TAG_MATHML);
const POLA_LEBAR = /^\d+(\.\d+)?em$/;
const LEBAR_UJI_PX = 40;
/** Ukuran pembilang/penyebut pecahan uji (mspace). */
const SISI_PECAHAN_UJI_PX = 20;
const TOLERANSI_PX = 1;

/**
 * true jika kotak pembilang dan penyebut tersusun sebagai pecahan: keduanya berukuran sesuai mspace,
 * pembilang seluruhnya di atas penyebut, dan keduanya tumpang tindih secara mendatar (satu kolom).
 * Dua kotak yang berjajar ke samping (mfrac tidak ditata) atau berukuran 0 (MathML tidak dikenal) → false.
 */
export function kotakPecahanBertingkat(atas, bawah) {
  const ukuranSah = (k) => Math.abs(k.width - SISI_PECAHAN_UJI_PX) <= TOLERANSI_PX
    && Math.abs(k.height - SISI_PECAHAN_UJI_PX) <= TOLERANSI_PX;
  if (!ukuranSah(atas) || !ukuranSah(bawah)) return false;
  const diAtas = atas.bottom <= bawah.top + TOLERANSI_PX;
  const satuKolom = atas.left < bawah.right && bawah.left < atas.right;
  return diAtas && satuKolom;
}

/** Hasil deteksi pasti per dokumen. Hasil "tidak bisa diukur" tidak disimpan agar dicoba lagi nanti. */
const dukunganTersimpan = new WeakMap();

/**
 * true jika browser menata letak pecahan MathML (<mfrac> bertingkat); false jika tidak, termasuk jika
 * MathML hanya dikenali sebagian (mspace ditata, mfrac tidak). Jika tata letak tidak bisa diukur
 * (tanpa body, tanpa getBoundingClientRect, atau lebar pembanding 0 seperti di lingkungan tes),
 * dianggap didukung sehingga perilaku MathML yang sudah ada tidak berubah.
 * Elemen uji tidak terlihat (visibility hidden, di luar layar, aria-hidden) dan langsung dihapus.
 * @param {Document} [dok]
 * @returns {boolean}
 */
export function mathmlDidukung(dok = globalThis.document) {
  if (!dok || (typeof dok !== 'object' && typeof dok !== 'function')) return true;
  if (dukunganTersimpan.has(dok)) return dukunganTersimpan.get(dok);
  const induk = dok.body ?? dok.documentElement;
  if (!induk || typeof induk.append !== 'function') return true;

  const uji = dok.createElement('div');
  uji.setAttribute('aria-hidden', 'true');
  if (uji.style) uji.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap';
  const pembanding = dok.createElement('span');
  if (pembanding.style) pembanding.style.cssText = `display:inline-block;width:${LEBAR_UJI_PX}px;height:1px`;
  // Pecahan uji: <math><mfrac><mspace 20×20/><mspace 20×20/></mfrac></math>.
  const math = dok.createElementNS(NS_MATHML, 'math');
  const pecahan = dok.createElementNS(NS_MATHML, 'mfrac');
  const [atas, bawah] = [0, 1].map(() => {
    const s = dok.createElementNS(NS_MATHML, 'mspace');
    s.setAttribute('width', `${SISI_PECAHAN_UJI_PX}px`);
    s.setAttribute('height', `${SISI_PECAHAN_UJI_PX}px`);
    return s;
  });
  pecahan.append(atas, bawah);
  math.append(pecahan);
  uji.append(pembanding, math);

  let hasil = null;
  try {
    induk.append(uji);
    const lebarPembanding = pembanding.getBoundingClientRect?.().width ?? 0;
    // Tata letak HTML terukur → hasil pasti; jika tidak (lingkungan tanpa tata letak), dianggap didukung.
    if (lebarPembanding > 0) {
      const kotakAtas = atas.getBoundingClientRect?.();
      const kotakBawah = bawah.getBoundingClientRect?.();
      hasil = Boolean(kotakAtas && kotakBawah) && kotakPecahanBertingkat(kotakAtas, kotakBawah);
    }
  } catch {
    hasil = null;
  } finally {
    uji.remove?.();
  }
  if (hasil === null) return true;
  dukunganTersimpan.set(dok, hasil);
  return hasil;
}

/** Pohon dari latexKeMathml → elemen MathML. Tag di luar daftar diganti teks kosong. */
export function buatMathml(dok, simpul) {
  if (!TAG_MATHML_SET.has(simpul.tag)) return dok.createTextNode('');
  const e = dok.createElementNS(NS_MATHML, simpul.tag);
  const atribut = simpul.atribut ?? {};
  if (atribut.display === 'block') e.setAttribute('display', 'block');
  if (typeof atribut.width === 'string' && POLA_LEBAR.test(atribut.width)) e.setAttribute('width', atribut.width);
  if (typeof simpul.teks === 'string') e.textContent = simpul.teks;
  for (const anak of simpul.anak ?? []) e.append(buatMathml(dok, anak));
  return e;
}

/**
 * Rumus untuk ditampilkan: elemen MathML jika didukung; jika tidak, teks linear yang setara
 * (baris rumus dipisah <br>). Selalu mengembalikan daftar simpul.
 * @param {Document} dok
 * @param {object} pohon hasil latexKeMathml (bukan null)
 * @returns {Node[]}
 */
export function simpulRumus(dok, pohon) {
  if (mathmlDidukung(dok)) return [buatMathml(dok, pohon)];
  const hasil = [];
  mathmlKeTeks(pohon).split('\n').forEach((baris, k) => {
    if (k > 0) hasil.push(dok.createElement('br'));
    hasil.push(dok.createTextNode(baris));
  });
  return hasil;
}

/**
 * Teks rumus biasa → simpul DOM: teks apa adanya, dan pecahan garis miring (p/100, 8/12, B/(M × p))
 * sebagai pecahan bertingkat MathML. Jika sebuah pecahan gagal dirender, atau browser tidak mendukung
 * MathML, teks aslinya yang ditampilkan (sama persis dengan data).
 * @param {string} teks
 * @param {Document} [dok] untuk tes
 * @returns {Node[]}
 */
export function teksDenganPecahan(teks, dok = globalThis.document) {
  const bagian = uraiPecahanTeks(teks);
  if (bagian.some((b) => b.jenis === 'pecahan') && !mathmlDidukung(dok)) {
    return [dok.createTextNode(String(teks ?? ''))];
  }
  return bagian.map((b) => {
    if (b.jenis === 'teks') return dok.createTextNode(b.teks);
    const pohon = latexKeMathml(b.tex);
    if (!pohon) return dok.createTextNode(b.asli);
    const wadah = dok.createElement('span');
    wadah.className = 'pecahan-sebaris';
    wadah.append(buatMathml(dok, pohon));
    return wadah;
  });
}
