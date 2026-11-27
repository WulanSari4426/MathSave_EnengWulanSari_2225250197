/**
 * Pecahan bertingkat untuk TAMPILAN rumus (modul murni, tanpa DOM).
 *
 * Materi, bank soal, simulasi, dan petunjuk menulis pecahan dengan garis miring, misalnya
 * "B = M × (p/100) × t" atau "t = 8/12 tahun". Data itu TIDAK diubah. Modul ini hanya menemukan pecahan
 * di teks rumus dan menuliskannya sebagai \frac{…}{…} agar dirender latexKeMathml menjadi pembilang di atas
 * penyebut. Nilai dan urutan hitung tidak berubah: hanya garis miring yang diganti garis pecahan, dan kurung
 * yang membungkus seluruh pembilang/penyebut (B/(M × p)) dilepas karena garis pecahan sudah mengelompokkannya.
 *
 * Aturan sengaja sempit, agar teks biasa tidak ikut berubah:
 * - Operand hanya: bilangan (8, 1.000.000, 0,5), SATU huruf (p, B) yang tidak menempel huruf/angka lain,
 *   atau kelompok kurung seimbang yang isinya hanya bilangan, huruf tunggal, spasi, dan operator.
 * - Tidak dikonversi: km/jam dan dan/atau (huruf ganda), tanggal dan rantai (12/11/2026, 1/2/3),
 *   alamat web, "Soal 5/6"/"nomor 5/6", Rp200.000/bulan, dan satuan seperti "9,8 m/s".
 * - Tidak dikonversi jika pembilang tepat didahului ÷, /, \div, atau ^ ("12 ÷ 6/2", "2^3/4"), atau jika
 *   penyebut tepat diikuti ^ ("3/4^2", "3/4 ^ 2"), karena garis pecahan akan mengubah urutan hitung.
 * - Mode TeX (rumus Tutor AI): isi \text{…} tidak disentuh, dan \frac yang sudah ada tetap apa adanya.
 */

const HURUF = /[A-Za-z]/;
const ANGKA = /\d/;
/** Karakter yang tidak boleh menempel di luar operand (tanda teks biasa, rantai, atau perintah TeX). */
const PENEMPEL = /[A-Za-z0-9_/\\]/;
/** Isi kelompok kurung yang boleh menjadi pembilang/penyebut. */
const ISI_KELOMPOK = /^[\d.,\sA-Za-z+\-−×÷·*()/%]+$/;
/** Pecahan setelah kata penomoran: "Soal 5/6", "Soal 2 · 5/6", "nomor 3/10" bukan rumus. */
const AWALAN_NOMOR = /\b(?:soal|nomor|no|hal|halaman|layar|langkah)\.?\s*(?:\d+\s*[·:.-]\s*)?$/i;
/**
 * Operator tepat di kiri pembilang yang membuat konversi mengubah makna: pembagian (÷, /, \div) dan pangkat (^).
 * "12 ÷ 6/2" dibaca kiri ke kanan = (12 ÷ 6) ÷ 2 = 1, sedangkan "12 ÷ \frac{6}{2}" terbaca 4.
 * "2^3/4" = 8 ÷ 4, sedangkan "2^\frac{3}{4}" adalah 2 pangkat 3/4. Bagian itu dibiarkan apa adanya.
 */
const OPERATOR_PENGIKAT_KIRI = /(?:÷|\/|\^|\\div)\s*$/;
/** Pangkat tepat setelah penyebut: "3/4^2" = 3 ÷ 16, sedangkan "\frac{3}{4}^2" terbaca (3/4)². Dibiarkan apa adanya. */
const PANGKAT_KANAN = /^\s*\^/;
const PERINTAH_TEKS_TEX = /\\(?:text|mathrm|textrm|textbf|mbox)\s*\{[^{}]*\}/g;
const PERINTAH_TEX = /\\[a-zA-Z]+/g;

function pasanganKiri(s, tutup) {
  let dalam = 0;
  for (let i = tutup; i >= 0; i -= 1) {
    if (s[i] === ')') dalam += 1;
    else if (s[i] === '(') { dalam -= 1; if (dalam === 0) return i; }
  }
  return -1;
}

function pasanganKanan(s, buka) {
  let dalam = 0;
  for (let i = buka; i < s.length; i += 1) {
    if (s[i] === '(') dalam += 1;
    else if (s[i] === ')') { dalam -= 1; if (dalam === 0) return i; }
  }
  return -1;
}

function kelompokSah(isi, tex) {
  const tanpaPerintah = tex ? isi.replace(PERINTAH_TEX, ' ') : isi;
  if (!tanpaPerintah.trim() || !ISI_KELOMPOK.test(tanpaPerintah)) return false;
  if (/[A-Za-z]{2}/.test(tanpaPerintah)) return false; // ada kata, bukan rumus
  return /[A-Za-z\d]/.test(tanpaPerintah);
}

/** Operand di kiri garis miring yang berakhir di indeks `i`. */
function operandKiri(s, i, tex) {
  if (i < 0) return null;
  if (s[i] === ')') {
    const buka = pasanganKiri(s, i);
    if (buka < 0) return null;
    const isi = s.slice(buka + 1, i);
    return kelompokSah(isi, tex) ? { awal: buka, isi } : null;
  }
  if (ANGKA.test(s[i])) {
    let j = i;
    while (j >= 0 && /[\d.,]/.test(s[j])) j -= 1;
    let awal = j + 1;
    while (!ANGKA.test(s[awal])) awal += 1; // titik/koma di depan bukan bagian bilangan
    return { awal, isi: s.slice(awal, i + 1) };
  }
  if (HURUF.test(s[i])) return { awal: i, isi: s[i] };
  return null;
}

/** Operand di kanan garis miring yang dimulai di indeks `i`. */
function operandKanan(s, i, tex) {
  if (i >= s.length) return null;
  if (s[i] === '(') {
    const tutup = pasanganKanan(s, i);
    if (tutup < 0) return null;
    const isi = s.slice(i + 1, tutup);
    return kelompokSah(isi, tex) ? { akhir: tutup + 1, isi } : null;
  }
  const bilangan = /^\d+(?:[.,]\d+)*/.exec(s.slice(i));
  if (bilangan) return { akhir: i + bilangan[0].length, isi: bilangan[0] };
  if (HURUF.test(s[i])) return { akhir: i + 1, isi: s[i] };
  return null;
}

/** Rentang yang tidak boleh disentuh (isi \text{…} di mode TeX). */
function rentangTerlindung(s, tex) {
  if (!tex) return [];
  return [...s.matchAll(PERINTAH_TEKS_TEX)].map((m) => [m.index, m.index + m[0].length]);
}

/**
 * Semua pecahan garis miring yang aman dikonversi, urut dari kiri, tanpa tumpang tindih.
 * @param {string} s
 * @param {{ tex?: boolean }} [opsi] tex = true untuk isi rumus LaTeX Tutor AI
 * @returns {{ awal: number, akhir: number, pembilang: string, penyebut: string }[]}
 */
export function cariPecahan(s, { tex = false } = {}) {
  const teks = String(s ?? '');
  const terlindung = rentangTerlindung(teks, tex);
  const hasil = [];
  let batasKiri = 0;
  for (let k = teks.indexOf('/'); k >= 0; k = teks.indexOf('/', k + 1)) {
    if (k < batasKiri || terlindung.some(([a, b]) => k >= a && k < b)) continue;
    let i = k - 1;
    while (i >= 0 && teks[i] === ' ') i -= 1;
    let j = k + 1;
    while (j < teks.length && teks[j] === ' ') j += 1;
    const kiri = operandKiri(teks, i, tex);
    const kanan = operandKanan(teks, j, tex);
    if (!kiri || !kanan || kiri.awal < batasKiri) continue;
    if (PENEMPEL.test(teks[kiri.awal - 1] ?? '') || PENEMPEL.test(teks[kanan.akhir] ?? '')) continue;
    if (AWALAN_NOMOR.test(teks.slice(Math.max(0, kiri.awal - 20), kiri.awal))) continue;
    if (OPERATOR_PENGIKAT_KIRI.test(teks.slice(0, kiri.awal))) continue;
    if (PANGKAT_KANAN.test(teks.slice(kanan.akhir))) continue;
    // Satuan seperti "9,8 m/s" atau "5 m/s²": huruf tunggal tepat setelah bilangan, atau diikuti pangkat.
    if (HURUF.test(kiri.isi) && kiri.isi.length === 1 && /\d\s*$/.test(teks.slice(0, kiri.awal))) continue;
    if (HURUF.test(kanan.isi) && kanan.isi.length === 1 && /^[²³^]/.test(teks.slice(kanan.akhir))) continue;
    hasil.push({ awal: kiri.awal, akhir: kanan.akhir, pembilang: kiri.isi.trim(), penyebut: kanan.isi.trim() });
    batasKiri = kanan.akhir;
  }
  return hasil;
}

/** Operator teks biasa → perintah TeX (× tampil sebagai operator, bukan huruf). */
function operatorKeTex(s) {
  return s
    .replace(/×|\*/g, ' \\times ')
    .replace(/÷/g, ' \\div ')
    .replace(/·/g, ' \\cdot ')
    .replace(/(?<!\\)%/g, '\\%')
    .replace(/ {2,}/g, ' ');
}

/** Ekspresi teks (pembilang/penyebut) → TeX, termasuk pecahan bersarang. */
function ekspresiKeTex(s, tex) {
  const daftar = cariPecahan(s, { tex });
  let hasil = '';
  let posisi = 0;
  for (const p of daftar) {
    hasil += operatorKeTex(s.slice(posisi, p.awal));
    hasil += `\\frac{${ekspresiKeTex(p.pembilang, tex).trim()}}{${ekspresiKeTex(p.penyebut, tex).trim()}}`;
    posisi = p.akhir;
  }
  return hasil + operatorKeTex(s.slice(posisi));
}

/**
 * Teks biasa (materi, pembahasan, opsi, petunjuk, simulasi, teks Tutor AI) → potongan teks dan pecahan.
 * Teks di luar pecahan tidak diubah sama sekali.
 * @param {string} teks
 * @returns {Array<{ jenis: 'teks', teks: string } | { jenis: 'pecahan', tex: string, asli: string }>}
 */
export function uraiPecahanTeks(teks) {
  const s = String(teks ?? '');
  const hasil = [];
  let posisi = 0;
  for (const p of cariPecahan(s)) {
    if (p.awal > posisi) hasil.push({ jenis: 'teks', teks: s.slice(posisi, p.awal) });
    hasil.push({
      jenis: 'pecahan',
      tex: `\\frac{${ekspresiKeTex(p.pembilang, false).trim()}}{${ekspresiKeTex(p.penyebut, false).trim()}}`,
      asli: s.slice(p.awal, p.akhir),
    });
    posisi = p.akhir;
  }
  if (posisi < s.length) hasil.push({ jenis: 'teks', teks: s.slice(posisi) });
  return hasil;
}

/**
 * Isi rumus LaTeX (Tutor AI): pecahan garis miring sederhana → \frac. \frac yang sudah ada, \text{…},
 * dan bagian lain tidak diubah.
 * @param {string} tex
 * @returns {string}
 */
export function garisMiringKeFrac(tex) {
  const s = String(tex ?? '');
  const daftar = cariPecahan(s, { tex: true });
  if (!daftar.length) return s;
  let hasil = '';
  let posisi = 0;
  for (const p of daftar) {
    hasil += s.slice(posisi, p.awal);
    hasil += `\\frac{${ekspresiKeTex(p.pembilang, true).trim()}}{${ekspresiKeTex(p.penyebut, true).trim()}}`;
    posisi = p.akhir;
  }
  return hasil + s.slice(posisi);
}
