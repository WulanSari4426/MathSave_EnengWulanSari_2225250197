// Tes kontrak Fase 6–10: pembungkus frontend ASLI (src/layanan/api.js) dipanggil terhadap fungsi SQL ASLI
// (migrasi + supabase/seed/soal.sql) di PGlite. Menangkap nama parameter atau bentuk data yang tidak cocok,
// yang tidak terlihat di tes logika maupun tes SQL yang terpisah.
import { describe, test, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buatDb, buatSiswa, rpcSebagai, sebagaiAdmin } from '../db/bantuDb.js';
import {
  ambilProfil, simpanKemajuan, ambilSoalLatihan, ambilPetunjuk, periksaPemahaman, periksaJawabanLatihan,
  mulaiKuis, simpanJawabanKuis, statusKuis, selesaikanKuis, ringkasanKemajuan, riwayatBelajar, simpanPenjelasan,
  ambilPenjelasanSaya,
} from '../../src/layanan/api.js';
import { sebagai } from '../db/bantuDb.js';
import { periksaIsiPenjelasan } from '../../src/logika/latihan.js';
import { SEMUA_SOAL } from '../../supabase/seed/data/bankSoal.js';
import { susunDiketahui } from '../../src/logika/latihan.js';
import { petaTersimpan, cocokkanAntrean, ringkasStatus, statusSoal } from '../../src/logika/kuis.js';
import { barisAktivitas, saranBerikutnya } from '../../src/logika/riwayat.js';
import { URUTAN_SUB_MATERI } from '../../src/data/materi.js';

const SQL_SOAL = readFileSync(join(import.meta.dirname, '..', '..', 'supabase', 'seed', 'soal.sql'), 'utf8');

/** Klien tiruan dengan antarmuka supabase.rpc(): { data, error }, galat seperti PostgREST. */
function klienUntuk(db, siswa) {
  return {
    async rpc(nama, parameter = {}) {
      try {
        return { data: await rpcSebagai(db, siswa, nama, parameter), error: null };
      } catch (e) {
        return { data: null, error: { message: e.message, details: e.detail ?? null } };
      }
    },
  };
}

let db;
let perKode;
beforeAll(async () => {
  db = await buatDb();
  await sebagaiAdmin(db);
  await db.exec(SQL_SOAL);
  const { rows } = await db.query('select id, kode from public.soal');
  const data = Object.fromEntries(SEMUA_SOAL.map((s) => [s.kode, s]));
  perKode = Object.fromEntries(rows.map((r) => [r.id, data[r.kode]]));
}, 120000);

describe('Fase 6: materi dan kemajuan', () => {
  test('simpan_kemajuan dari halaman Subbab → ringkasan Beranda/Belajar', async () => {
    const klien = klienUntuk(db, await buatSiswa(db, { nama: 'rani_08' }));
    expect((await ambilProfil({ klien })).data.nama_panggilan).toBe('rani_08');
    expect(await simpanKemajuan('P0', 'sedang', 2, { klien })).toEqual({ ok: true, data: { ok: true } });
    for (const id of ['P0', 'M1', 'M2']) expect((await simpanKemajuan(id, 'selesai', 6, { klien })).ok).toBe(true);
    // "selesai" tidak kembali menjadi "sedang" saat siswa membuka ulang kartu
    expect((await simpanKemajuan('M1', 'sedang', 0, { klien })).ok).toBe(true);
    const r = await ringkasanKemajuan({ klien });
    expect(r.data).toMatchObject({ sub_materi_selesai: 3, total_sub_materi: URUTAN_SUB_MATERI.length, sub_materi_lanjut: 'M3' });
    expect(saranBerikutnya(r.data)).toMatchObject({ href: '#/belajar/M3' });
    expect((await simpanKemajuan('M9', 'selesai', 0, { klien })).kode_galat).toBe('INPUT_TIDAK_VALID');
  });
});

describe('Fase 8: latihan lewat api.js', () => {
  test('ambil soal, Pahami Soal, petunjuk 1–3, periksa salah lalu benar', async () => {
    const klien = klienUntuk(db, await buatSiswa(db));
    const soal = await ambilSoalLatihan('M3', 2, 5, { klien });
    expect(soal.ok).toBe(true);
    expect(soal.data.length).toBeGreaterThan(0);
    const s = soal.data[0];
    const bank = perKode[s.id];
    expect(s).not.toHaveProperty('jawaban');
    expect(s.bentuk).toBe('isian');

    // Panel Pahami Soal: isian siswa → susunDiketahui → periksa_pemahaman
    const isian = { modal: String(bank.diketahui.modal), suku_bunga: String(bank.diketahui.suku_bunga), lama: String(bank.diketahui.lama), satuan_lama: bank.diketahui.satuan_lama };
    const susun = susunDiketahui(isian);
    const tepat = await periksaPemahaman(s.id, susun.diketahui, bank.ditanya, { klien });
    expect(tepat.data.semua_tepat).toBe(true);
    const keliru = await periksaPemahaman(s.id, { ...susun.diketahui, satuan_lama: 'tahun' }, bank.ditanya, { klien });
    expect(keliru.data).toMatchObject({ semua_tepat: false, pesan: 'Periksa lagi satuan lama menabung pada soal.' });

    for (const level of [1, 2, 3]) {
      const p = await ambilPetunjuk(s.id, level, { klien });
      expect(p.ok).toBe(true);
      expect(p.data.teks).toBe(bank.petunjuk[level - 1]);
      expect(p.data.level_maks).toBe(3);
    }
    expect((await ambilPetunjuk(s.id, 4, { klien })).kode_galat).toBe('INPUT_TIDAK_VALID');

    const salah = await periksaJawabanLatihan({ soalId: s.id, jawaban: bank.pola_kesalahan[0].nilai, jumlahPetunjuk: 3, durasiDetik: 40 }, { klien });
    expect(salah.data).toMatchObject({ benar: false, jenis_kesalahan: bank.pola_kesalahan[0].jenis });
    expect(salah.data.pembahasan).toHaveLength(4);
    const benar = await periksaJawabanLatihan({ soalId: s.id, jawaban: bank.jawaban, jumlahPetunjuk: 3, durasiDetik: 60 }, { klien });
    expect(benar.data).toMatchObject({ benar: true, jenis_kesalahan: null });
  });

  test('soal kuis tidak bisa dibuka lewat latihan (KF-14)', async () => {
    const klien = klienUntuk(db, await buatSiswa(db));
    const idKuis = Object.entries(perKode).find(([, s]) => s.bank === 'kuis' && s.bentuk === 'isian')[0];
    expect((await ambilPetunjuk(idKuis, 1, { klien })).kode_galat).toBe('SOAL_TIDAK_DITEMUKAN');
    expect((await periksaJawabanLatihan({ soalId: idKuis, jawaban: 1, jumlahPetunjuk: 0, durasiDetik: 1 }, { klien })).kode_galat)
      .toBe('SOAL_TIDAK_DITEMUKAN');
  });
});

describe('F-11: simpan penjelasan lewat api.js', () => {
  test('ditolak sebelum soal dijawab benar; tersimpan setelah benar; batas 500 karakter', async () => {
    const siswa = await buatSiswa(db);
    const klien = klienUntuk(db, siswa);
    const s = (await ambilSoalLatihan('M3', 1, 5, { klien })).data[0];
    const bank = perKode[s.id];
    const isi = periksaIsiPenjelasan('  Karena 8 bulan harus diubah ke tahun dulu.  ');

    // Belum pernah benar (baru salah) → ditolak server
    expect((await simpanPenjelasan(s.id, isi.isi, { klien })).kode_galat).toBe('INPUT_TIDAK_VALID');
    await periksaJawabanLatihan({ soalId: s.id, jawaban: bank.pola_kesalahan[0].nilai, jumlahPetunjuk: 0, durasiDetik: 5 }, { klien });
    expect((await simpanPenjelasan(s.id, isi.isi, { klien })).kode_galat).toBe('INPUT_TIDAK_VALID');

    // Setelah benar → tersimpan, milik siswa itu, isi sudah dirapikan
    await periksaJawabanLatihan({ soalId: s.id, jawaban: bank.jawaban, jumlahPetunjuk: 0, durasiDetik: 9 }, { klien });
    expect(await simpanPenjelasan(s.id, isi.isi, { klien })).toEqual({ ok: true, data: { ok: true } });
    await sebagaiAdmin(db);
    const { rows } = await db.query('select isi from public.penjelasan_siswa where siswa_id = $1 and soal_id = $2', [siswa.siswaId, s.id]);
    expect(rows.map((r) => r.isi)).toEqual(['Karena 8 bulan harus diubah ke tahun dulu.']);

    // Batas server sama dengan batas perangkat
    expect((await simpanPenjelasan(s.id, 'a'.repeat(501), { klien })).kode_galat).toBe('INPUT_TIDAK_VALID');
    expect((await simpanPenjelasan(s.id, 'a'.repeat(500), { klien })).ok).toBe(true);
  });
});

/**
 * Klien tiruan untuk SELECT langsung (supabase.from(...).select().eq().order().limit()).
 * Kueri dijalankan sebagai peran `authenticated` siswa itu, sehingga RLS ASLI dari migrasi berlaku.
 * Setiap kueri dicatat agar tes bisa memastikan frontend hanya memfilter soal_id (tanpa siswa_id).
 */
function klienBaca(db, siswa, catat = []) {
  return {
    from(tabel) {
      const q = { tabel, kolom: '*', filter: [], urut: null, batas: null };
      const jalankan = async () => {
        catat.push(q);
        try {
          await sebagai(db, siswa.authId);
          const where = q.filter.map(([k], i) => `${k} = $${i + 1}`).join(' and ');
          const sql = `select ${q.kolom} from public.${q.tabel}${where ? ` where ${where}` : ''}`
            + `${q.urut ? ` order by ${q.urut[0]} ${q.urut[1] ? 'asc' : 'desc'}` : ''}${q.batas ? ` limit ${q.batas}` : ''}`;
          const { rows } = await db.query(sql, q.filter.map(([, v]) => v));
          return { data: rows, error: null };
        } catch (e) {
          return { data: null, error: { message: e.message } };
        } finally {
          await sebagaiAdmin(db);
        }
      };
      const b = {
        select(k) { q.kolom = k; return b; },
        eq(k, v) { q.filter.push([k, v]); return b; },
        order(k, { ascending = true } = {}) { q.urut = [k, ascending]; return b; },
        limit(n) { q.batas = n; return b; },
        then(selesai, gagal) { return jalankan().then(selesai, gagal); },
      };
      return b;
    },
  };
}

describe('F-11: membaca kembali penjelasan milik sendiri (SELECT langsung + RLS)', () => {
  async function siswaDenganSoalBenar() {
    const siswa = await buatSiswa(db);
    const klien = klienUntuk(db, siswa);
    const s = (await ambilSoalLatihan('M4', 1, 5, { klien })).data[0];
    await periksaJawabanLatihan({ soalId: s.id, jawaban: perKode[s.id].jawaban, jumlahPetunjuk: 0, durasiDetik: 7 }, { klien });
    return { siswa, klien, soal: s };
  }

  test('penjelasan milik sendiri terbaca; hanya soal_id yang dikirim, tanpa siswa_id', async () => {
    const { siswa, klien, soal } = await siswaDenganSoalBenar();
    expect((await simpanPenjelasan(soal.id, 'Karena bunga ditambah ke modal awal.', { klien })).ok).toBe(true);
    const catat = [];
    const hasil = await ambilPenjelasanSaya(soal.id, { klien: klienBaca(db, siswa, catat) });
    expect(hasil.ok).toBe(true);
    expect(hasil.data.isi).toBe('Karena bunga ditambah ke modal awal.');
    expect(hasil.data.dibuat_pada).toBeTruthy();
    expect(catat).toEqual([{ tabel: 'penjelasan_siswa', kolom: 'isi, dibuat_pada', filter: [['soal_id', soal.id]], urut: ['dibuat_pada', false], batas: 1 }]);
  });

  test('soal tanpa penjelasan → data null (keadaan kosong)', async () => {
    const { siswa, soal } = await siswaDenganSoalBenar();
    expect(await ambilPenjelasanSaya(soal.id, { klien: klienBaca(db, siswa) })).toEqual({ ok: true, data: null });
  });

  test('siswa lain tidak bisa membaca penjelasan siswa ini (RLS), walau memakai soal_id yang sama', async () => {
    const pemilik = await siswaDenganSoalBenar();
    await simpanPenjelasan(pemilik.soal.id, 'Rahasia milik pemilik.', { klien: pemilik.klien });
    const lain = await buatSiswa(db);
    expect(await ambilPenjelasanSaya(pemilik.soal.id, { klien: klienBaca(db, lain) })).toEqual({ ok: true, data: null });
    // Tanpa filter soal_id pun, siswa lain tidak melihat satu baris pun milik pemilik
    await sebagai(db, lain.authId);
    const { rows } = await db.query('select isi from public.penjelasan_siswa');
    await sebagaiAdmin(db);
    expect(rows.map((r) => r.isi)).not.toContain('Rahasia milik pemilik.');
  });

  test('jika pernah tersimpan lebih dari sekali, yang terbaru yang dikembalikan; baris lama tidak diubah', async () => {
    const { siswa, klien, soal } = await siswaDenganSoalBenar();
    await simpanPenjelasan(soal.id, 'Penjelasan pertama.', { klien });
    await sebagaiAdmin(db);
    await db.query(`update public.penjelasan_siswa set dibuat_pada = now() - interval '1 day' where siswa_id = $1`, [siswa.siswaId]);
    await simpanPenjelasan(soal.id, 'Penjelasan kedua.', { klien });
    expect((await ambilPenjelasanSaya(soal.id, { klien: klienBaca(db, siswa) })).data.isi).toBe('Penjelasan kedua.');
    await sebagaiAdmin(db);
    const { rows } = await db.query('select isi from public.penjelasan_siswa where siswa_id = $1 order by dibuat_pada', [siswa.siswaId]);
    expect(rows.map((r) => r.isi)).toEqual(['Penjelasan pertama.', 'Penjelasan kedua.']);
  });
});

describe('F-11: ambilPenjelasanSaya menangani galat dengan aman', () => {
  const klienGagal = (perilaku) => ({
    from: () => {
      const b = {
        select: () => b, eq: () => b, order: () => b, limit: () => b,
        then: (selesai, gagal) => perilaku().then(selesai, gagal),
      };
      return b;
    },
  });

  test('jaringan putus (lempar galat) → GALAT_JARINGAN, tidak melempar', async () => {
    const hasil = await ambilPenjelasanSaya('a1b2', { klien: klienGagal(() => Promise.reject(new TypeError('Failed to fetch'))) });
    expect(hasil).toEqual({ ok: false, kode_galat: 'GALAT_JARINGAN' });
  });

  test('galat dari server diterjemahkan; galat lain → GALAT_SERVER', async () => {
    expect(await ambilPenjelasanSaya('a1b2', { klien: klienGagal(async () => ({ data: null, error: { message: 'Failed to fetch' } })) }))
      .toEqual({ ok: false, kode_galat: 'GALAT_JARINGAN' });
    expect(await ambilPenjelasanSaya('a1b2', { klien: klienGagal(async () => ({ data: null, error: { message: 'permission denied for table penjelasan_siswa' } })) }))
      .toEqual({ ok: false, kode_galat: 'GALAT_SERVER' });
    expect(await ambilPenjelasanSaya('a1b2', { klien: klienGagal(async () => ({ data: [{ isi: 5 }], error: null })) }))
      .toEqual({ ok: false, kode_galat: 'GALAT_SERVER' });
  });

  test('tanpa klien atau soal_id tidak sah → tidak ada kueri', async () => {
    expect(await ambilPenjelasanSaya('a1b2', { klien: null })).toEqual({ ok: false, kode_galat: 'BELUM_TERHUBUNG' });
    let dipanggil = false;
    const klien = { from: () => { dipanggil = true; throw new Error('tidak boleh'); } };
    for (const id of ['', null, undefined, 5]) {
      expect(await ambilPenjelasanSaya(id, { klien })).toEqual({ ok: false, kode_galat: 'INPUT_TIDAK_VALID' });
    }
    expect(dipanggil).toBe(false);
  });
});

describe('Fase 9: kuis lewat api.js dan logika perangkat', () => {
  test('mulai → simpan jawaban (pilihan ganda dengan id opsi, isian dengan angka) → lanjutkan → kumpulkan → hasil', async () => {
    const klien = klienUntuk(db, await buatSiswa(db));
    const awal = await statusKuis({ klien });
    expect(awal.data.percobaan).toMatchObject({ maks: 2, digunakan: 0, sisa: 2, nilai_tertinggi: null });

    const sesi = (await mulaiKuis({ klien })).data;
    expect(sesi.soal).toHaveLength(20);
    expect(sesi.soal.filter((s) => s.bentuk === 'pilihan_ganda')).toHaveLength(15);
    expect(Date.parse(sesi.batas_waktu) - Date.parse(sesi.mulai_pada)).toBe(30 * 60 * 1000);

    // Jawab 10 soal pertama dengan benar
    for (const s of sesi.soal.slice(0, 10)) {
      const bank = perKode[s.id];
      const hasil = await simpanJawabanKuis({
        sesiKuisId: sesi.sesi_kuis_id, soalId: s.id,
        jawaban: bank.bentuk === 'isian' ? bank.jawaban : null,
        opsiId: bank.bentuk === 'pilihan_ganda' ? bank.opsi.find((o) => o.kunci).id : null,
      }, { klien });
      expect(hasil).toEqual({ ok: true, data: { tersimpan: true } });
    }
    // Membuka kuis lagi: sesi sama, waktu tidak diulang, jawaban tersimpan dipakai perangkat
    const lagi = (await statusKuis({ klien })).data;
    expect(lagi.sesi_aktif.sesi_kuis_id).toBe(sesi.sesi_kuis_id);
    expect(lagi.sesi_aktif.batas_waktu).toBe(sesi.batas_waktu);
    const tersimpan = petaTersimpan(lagi.sesi_aktif.jawaban_tersimpan);
    expect(Object.keys(tersimpan)).toHaveLength(10);
    // Antrean offline yang ternyata sudah sampai ke server dibuang; yang baru tetap "Belum terkirim"
    const s0 = sesi.soal[0];
    const antrean = cocokkanAntrean({ [s0.id]: tersimpan[s0.id], [sesi.soal[11].id]: { jawaban: 1, opsi: null } }, tersimpan);
    expect(Object.keys(antrean)).toEqual([sesi.soal[11].id]);
    expect(statusSoal(sesi.soal[11].id, tersimpan, antrean)).toBe('belum_terkirim');
    expect(ringkasStatus(sesi.soal, tersimpan, {}).belum_dijawab).toHaveLength(10);

    const hasil = (await selesaikanKuis(sesi.sesi_kuis_id, { klien })).data;
    expect(hasil).toMatchObject({ skor: 50, jumlah_benar: 10, jumlah_salah: 10, jumlah_tidak_dijawab: 10, cara_selesai: 'siswa', sisa_percobaan: 1, nilai_tertinggi: 50 });
    // Jawaban setelah dikumpulkan ditolak
    expect((await simpanJawabanKuis({ sesiKuisId: sesi.sesi_kuis_id, soalId: sesi.soal[15].id, opsiId: 'o1' }, { klien })).kode_galat)
      .toBe('KUIS_SUDAH_SELESAI');
    // Urutan opsi di hasil sama dengan saat mengerjakan (KF-18 O6)
    const pg = sesi.soal.find((s) => s.bentuk === 'pilihan_ganda');
    expect(hasil.rincian.find((r) => r.soal_id === pg.id).opsi.map((o) => o.id)).toEqual(pg.opsi.map((o) => o.id));

    // Percobaan kedua lebih tinggi → nilai tertinggi berubah; percobaan ketiga ditolak
    const sesi2 = (await mulaiKuis({ klien })).data;
    for (const s of sesi2.soal) {
      const bank = perKode[s.id];
      await simpanJawabanKuis({
        sesiKuisId: sesi2.sesi_kuis_id, soalId: s.id,
        jawaban: bank.bentuk === 'isian' ? bank.jawaban : null,
        opsiId: bank.bentuk === 'pilihan_ganda' ? bank.opsi.find((o) => o.kunci).id : null,
      }, { klien });
    }
    expect((await selesaikanKuis(sesi2.sesi_kuis_id, { klien })).data).toMatchObject({ skor: 100, nilai_tertinggi: 100, sisa_percobaan: 0 });
    expect((await mulaiKuis({ klien })).kode_galat).toBe('BATAS_PERCOBAAN_KUIS');

    // Fase 10: Riwayat dari data yang sama
    const r = (await ringkasanKemajuan({ klien })).data;
    expect(r.kuis.nilai_tertinggi).toBe(100);
    expect(r.kuis.percobaan.map((p) => p.skor)).toEqual([50, 100]);
    const riwayat = (await riwayatBelajar(20, null, { klien })).data;
    const baris = riwayat.map(barisAktivitas);
    expect(baris.filter((b) => b.judul.startsWith('Kuis'))).toHaveLength(2);
    expect(baris[0].href).toBe(`#/kuis/hasil/${sesi2.sesi_kuis_id}`);
  }, 120000);

  test('bank soal kosong → BANK_SOAL_KURANG dengan rincian, kesempatan tidak berkurang', async () => {
    const dbKosong = await buatDb();
    const klien = klienUntuk(dbKosong, await buatSiswa(dbKosong));
    const hasil = await mulaiKuis({ klien });
    expect(hasil.kode_galat).toBe('BANK_SOAL_KURANG');
    expect(hasil.detail.kombinasi_kurang).toHaveLength(17);
    expect((await statusKuis({ klien })).data.percobaan.digunakan).toBe(0);
    // Latihan tanpa soal → daftar kosong (halaman menampilkan "Belum ada soal")
    expect((await ambilSoalLatihan('M3', 1, 5, { klien })).data).toEqual([]);
  }, 60000);
});
