// Fase 4 — "Selesai jika": siswa A tidak bisa membaca data siswa B,
// dan tabel soal tidak bisa dibaca langsung dari frontend. Juga: anon tanpa akses apa pun.
import { describe, test, expect, beforeAll } from 'vitest';
import {
  buatDb, buatSiswa, sebagai, sebagaiAdmin, sebagaiAnon, rpcSebagai, jalankanMigrasi,
} from './bantuDb.js';
import { tambahSoalLatihan } from './soalUji.js';

const SEMUA_TABEL = [
  'siswa', 'soal', 'sesi_kuis', 'kisi_kisi_kuis', 'sesi_kuis_soal', 'percobaan_jawaban',
  'kemajuan_materi', 'penjelasan_siswa', 'percobaan_masuk', 'status_masuk', 'reset_pin',
];

const RPC_SISWA = [
  'ambil_profil', 'simpan_kemajuan', 'ambil_soal_latihan', 'periksa_pemahaman', 'ambil_petunjuk',
  'periksa_jawaban', 'mulai_kuis', 'status_kuis', 'selesaikan_kuis', 'ringkasan_kemajuan',
  'riwayat_belajar', 'simpan_penjelasan',
];

let db;
let rani;
let budi;
let soalId;

beforeAll(async () => {
  db = await buatDb();
  rani = await buatSiswa(db, { nama: 'Rani' });
  budi = await buatSiswa(db, { nama: 'Budi' });
  soalId = await tambahSoalLatihan(db, 'M3-T2-01');
  await rpcSebagai(db, rani, 'simpan_kemajuan', { p_sub_materi: 'M1', p_status: 'sedang', p_kartu_terakhir: 2 });
  await rpcSebagai(db, rani, 'periksa_jawaban', {
    p_soal_id: soalId, p_jawaban: 80000, p_jumlah_petunjuk: 0, p_durasi_detik: 30, p_sesi_kuis_id: null,
  });
}, 60000);

describe('RLS aktif dan anon tanpa akses', () => {
  test('RLS aktif di semua tabel public', async () => {
    await sebagaiAdmin(db);
    const { rows } = await db.query(
      `select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(rows).toEqual([]);
  });

  test.each(SEMUA_TABEL)('anon tidak bisa membaca tabel %s', async (tabel) => {
    await sebagaiAnon(db);
    await expect(db.query(`select * from public.${tabel}`)).rejects.toThrow(/permission denied/);
    await sebagaiAdmin(db);
  });

  test('anon tidak bisa menjalankan fungsi apa pun di public', async () => {
    await sebagaiAdmin(db);
    const { rows } = await db.query(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`,
    );
    expect(rows).toEqual([]);
  });

  test('siswa hanya bisa menjalankan RPC yang terdaftar di api.md (fungsi internal tertutup)', async () => {
    await sebagaiAdmin(db);
    const { rows } = await db.query(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute')
       order by 1`,
    );
    expect(rows.map((r) => r.proname).sort()).toEqual([...RPC_SISWA, 'id_siswa_saya'].sort());
  });
});

describe('Siswa hanya melihat datanya sendiri (KF-05 L5)', () => {
  test('tabel siswa: Budi hanya melihat dirinya', async () => {
    await sebagai(db, budi.authId);
    const { rows } = await db.query('select nama_panggilan from public.siswa');
    await sebagaiAdmin(db);
    expect(rows).toEqual([{ nama_panggilan: 'Budi' }]);
  });

  test('Budi tidak melihat jawaban dan kemajuan Rani', async () => {
    await sebagai(db, budi.authId);
    const jawaban = await db.query('select * from public.percobaan_jawaban');
    const kemajuan = await db.query('select * from public.kemajuan_materi');
    await sebagaiAdmin(db);
    expect(jawaban.rows).toEqual([]);
    expect(kemajuan.rows).toEqual([]);
  });

  test('Rani melihat jawaban dan kemajuannya sendiri', async () => {
    await sebagai(db, rani.authId);
    const jawaban = await db.query('select benar from public.percobaan_jawaban');
    const kemajuan = await db.query('select sub_materi from public.kemajuan_materi');
    await sebagaiAdmin(db);
    expect(jawaban.rows).toEqual([{ benar: true }]);
    expect(kemajuan.rows).toEqual([{ sub_materi: 'M1' }]);
  });

  test('siswa tidak bisa menulis langsung ke tabel jawaban, kemajuan, atau profil', async () => {
    await sebagai(db, rani.authId);
    await expect(
      db.query(`insert into public.percobaan_jawaban (siswa_id, soal_id, benar)
                values ($1, $2, true)`, [rani.siswaId, soalId]),
    ).rejects.toThrow(/permission denied/);
    await expect(db.query(`update public.siswa set kelas = 'IX'`)).rejects.toThrow(/permission denied/);
    await expect(
      db.query(`insert into public.kemajuan_materi (siswa_id, sub_materi, status)
                values ($1, 'M2', 'selesai')`, [rani.siswaId]),
    ).rejects.toThrow(/permission denied/);
    await sebagaiAdmin(db);
  });

  // Migrasi 20261126000001: INSERT langsung ditutup. Sebelumnya ditolak RLS (row-level security);
  // sekarang ditolak lebih awal karena hak INSERT authenticated sudah dicabut.
  test('siswa tidak bisa menambah penjelasan atas nama siswa lain', async () => {
    await sebagai(db, budi.authId);
    await expect(
      db.query(`insert into public.penjelasan_siswa (siswa_id, soal_id, isi) values ($1, $2, 'x')`,
        [rani.siswaId, soalId]),
    ).rejects.toThrow(/permission denied/);
    await sebagaiAdmin(db);
  });

  test('siswa nonaktif ditolak TIDAK_MASUK', async () => {
    const nonaktif = await buatSiswa(db, { nama: 'Lama', aktif: false });
    await expect(rpcSebagai(db, nonaktif, 'ambil_profil')).rejects.toThrow(/TIDAK_MASUK/);
  });

  test('tanpa sesi (auth.uid kosong) ditolak TIDAK_MASUK', async () => {
    await sebagai(db, '00000000-0000-0000-0000-000000000000');
    await expect(db.query('select public.ambil_profil()')).rejects.toThrow(/TIDAK_MASUK/);
    await sebagaiAdmin(db);
  });
});

// ---------------------------------------------------------------------------
// F-11: penjelasan_siswa hanya ditambah lewat RPC simpan_penjelasan (migrasi 20261126000001)
// ---------------------------------------------------------------------------
describe('F-11 penjelasan_siswa: INSERT hanya lewat RPC, SELECT milik sendiri', () => {
  const sisipLangsung = (siswaId, idSoal) => db.query(
    `insert into public.penjelasan_siswa (siswa_id, soal_id, isi) values ($1, $2, 'langsung')`, [siswaId, idSoal],
  );

  test('INSERT langsung ditolak, termasuk untuk data milik sendiri pada soal yang sudah dijawab benar', async () => {
    await sebagai(db, rani.authId); // Rani sudah menjawab soalId dengan benar (beforeAll)
    await expect(sisipLangsung(rani.siswaId, soalId)).rejects.toThrow(/permission denied/);
    await sebagaiAdmin(db);
  });

  test('INSERT langsung untuk siswa lain juga ditolak', async () => {
    await sebagai(db, rani.authId);
    await expect(sisipLangsung(budi.siswaId, soalId)).rejects.toThrow(/permission denied/);
    await sebagaiAdmin(db);
  });

  test('INSERT langsung untuk soal yang belum pernah dijawab benar ditolak (celah yang ditutup)', async () => {
    const lain = await tambahSoalLatihan(db, 'F11-BELUM-01');
    await sebagai(db, budi.authId);
    await expect(sisipLangsung(budi.siswaId, lain)).rejects.toThrow(/permission denied/);
    await sebagaiAdmin(db);
    const { rows } = await db.query('select count(*)::int as n from public.penjelasan_siswa where soal_id = $1', [lain]);
    expect(rows[0].n).toBe(0);
  });

  test('UPDATE dan DELETE langsung juga ditolak', async () => {
    await sebagai(db, rani.authId);
    await expect(db.query(`update public.penjelasan_siswa set isi = 'ubah'`)).rejects.toThrow(/permission denied/);
    await expect(db.query('delete from public.penjelasan_siswa')).rejects.toThrow(/permission denied/);
    await sebagaiAdmin(db);
  });

  test('RPC simpan_penjelasan menolak soal yang belum dijawab benar, lalu berhasil setelah benar', async () => {
    const siswa = await buatSiswa(db, { nama: 'Citra' });
    await expect(rpcSebagai(db, siswa, 'simpan_penjelasan', { p_soal_id: soalId, p_isi: 'Belum benar.' }))
      .rejects.toThrow(/INPUT_TIDAK_VALID/);
    await rpcSebagai(db, siswa, 'periksa_jawaban', {
      p_soal_id: soalId, p_jawaban: 80000, p_jumlah_petunjuk: 0, p_durasi_detik: 20, p_sesi_kuis_id: null,
    });
    expect(await rpcSebagai(db, siswa, 'simpan_penjelasan', { p_soal_id: soalId, p_isi: 'Karena 8 bulan = 8/12 tahun.' }))
      .toEqual({ ok: true });
    await sebagaiAdmin(db);
    const { rows } = await db.query('select siswa_id, isi from public.penjelasan_siswa where siswa_id = $1', [siswa.siswaId]);
    expect(rows).toEqual([{ siswa_id: siswa.siswaId, isi: 'Karena 8 bulan = 8/12 tahun.' }]);
  });

  test('SELECT milik sendiri tetap berhasil; siswa lain tidak melihatnya', async () => {
    await rpcSebagai(db, rani, 'simpan_penjelasan', { p_soal_id: soalId, p_isi: 'Penjelasan Rani.' });
    await sebagai(db, rani.authId);
    const milikRani = await db.query('select isi from public.penjelasan_siswa where soal_id = $1', [soalId]);
    expect(milikRani.rows.map((r) => r.isi)).toContain('Penjelasan Rani.');
    await sebagai(db, budi.authId);
    const dilihatBudi = await db.query('select isi from public.penjelasan_siswa');
    expect(dilihatBudi.rows.map((r) => r.isi)).not.toContain('Penjelasan Rani.');
    await sebagaiAdmin(db);
  });

  test('katalog: authenticated hanya SELECT; anon tanpa hak; hanya kebijakan SELECT yang tersisa', async () => {
    await sebagaiAdmin(db);
    const { rows: hak } = await db.query(
      `select r as peran,
              has_table_privilege(r, 'public.penjelasan_siswa', 'SELECT') as sel,
              has_table_privilege(r, 'public.penjelasan_siswa', 'INSERT') as ins,
              has_table_privilege(r, 'public.penjelasan_siswa', 'UPDATE') as upd,
              has_table_privilege(r, 'public.penjelasan_siswa', 'DELETE') as del
       from unnest(array['authenticated', 'anon']) r order by 1`,
    );
    expect(hak).toEqual([
      { peran: 'anon', sel: false, ins: false, upd: false, del: false },
      { peran: 'authenticated', sel: true, ins: false, upd: false, del: false },
    ]);
    const { rows: publik } = await db.query(
      `select count(*)::int as n from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'penjelasan_siswa' and grantee in ('PUBLIC', 'anon')`,
    );
    expect(publik[0].n).toBe(0);
    const { rows: kebijakan } = await db.query(
      `select polname, polcmd from pg_policy where polrelid = 'public.penjelasan_siswa'::regclass order by 1`,
    );
    // polcmd 'r' = SELECT. Kebijakan INSERT (penjelasan_tambah_milik_sendiri) sudah dihapus.
    expect(kebijakan).toEqual([{ polname: 'penjelasan_baca_milik_sendiri', polcmd: 'r' }]);
    const { rows: rls } = await db.query(`select relrowsecurity from pg_class where oid = 'public.penjelasan_siswa'::regclass`);
    expect(rls[0].relrowsecurity).toBe(true);
  });

  test('hak EXECUTE simpan_penjelasan tidak berubah: authenticated ya, anon tidak', async () => {
    await sebagaiAdmin(db);
    const { rows } = await db.query(
      `select has_function_privilege('authenticated', 'public.simpan_penjelasan(uuid,text)', 'EXECUTE') as siswa,
              has_function_privilege('anon', 'public.simpan_penjelasan(uuid,text)', 'EXECUTE') as anon`,
    );
    expect(rows[0]).toEqual({ siswa: true, anon: false });
  });
});

describe('F-11 migrasi 20261126000001 aman untuk data yang sudah ada', () => {
  test('penjelasan yang sudah tersimpan sebelum migrasi tetap utuh; INSERT langsung berhenti setelah migrasi', async () => {
    const lama = await buatDb({ sebelum: '20261126000001' });
    const s = await buatSiswa(lama, { nama: 'Dewi' });
    const idSoal = await tambahSoalLatihan(lama, 'F11-MIG-01');
    await rpcSebagai(lama, s, 'periksa_jawaban', {
      p_soal_id: idSoal, p_jawaban: 80000, p_jumlah_petunjuk: 0, p_durasi_detik: 15, p_sesi_kuis_id: null,
    });
    await rpcSebagai(lama, s, 'simpan_penjelasan', { p_soal_id: idSoal, p_isi: 'Lewat RPC.' });
    // Sebelum migrasi: INSERT langsung milik sendiri masih bisa (celah yang dibuktikan audit)
    await sebagai(lama, s.authId);
    await lama.query(`insert into public.penjelasan_siswa (siswa_id, soal_id, isi) values ($1, $2, 'Langsung.')`, [s.siswaId, idSoal]);
    await sebagaiAdmin(lama);
    const potret = async () => (await lama.query('select id, siswa_id, soal_id, isi, dibuat_pada from public.penjelasan_siswa order by isi')).rows;
    const sebelum = await potret();
    expect(sebelum.map((r) => r.isi)).toEqual(['Langsung.', 'Lewat RPC.']);

    await jalankanMigrasi(lama, '20261126000001_cabut_insert_penjelasan.sql');
    expect(await potret()).toEqual(sebelum);
    await sebagai(lama, s.authId);
    await expect(lama.query(`insert into public.penjelasan_siswa (siswa_id, soal_id, isi) values ($1, $2, 'x')`, [s.siswaId, idSoal]))
      .rejects.toThrow(/permission denied/);
    expect((await lama.query('select isi from public.penjelasan_siswa order by isi')).rows.map((r) => r.isi))
      .toEqual(['Langsung.', 'Lewat RPC.']);
    await sebagaiAdmin(lama);
    // Dijalankan ulang tetap aman (idempoten)
    await jalankanMigrasi(lama, '20261126000001_cabut_insert_penjelasan.sql');
    expect(await potret()).toEqual(sebelum);
  }, 60000);
});

// Di PGlite, migrasi berjalan sebagai superuser, sehingga tes RPC di atas belum membuktikan kondisi production.
// Di Supabase production (katalog diperiksa 26 November 2026): pemilik tabel dan fungsi = postgres, BUKAN superuser,
// tetapi BYPASSRLS, dan RLS tabel tidak FORCE. Tes ini meniru kondisi itu di database terpisah.
describe('F-11 production: pemilik non-superuser ber-BYPASSRLS (database terpisah)', () => {
  let dbProd;
  let siswa;
  let idSoal;

  beforeAll(async () => {
    dbProd = await buatDb();
    await sebagaiAdmin(dbProd);
    const fungsiGalat = (await dbProd.query(`select oid::regprocedure::text as f from pg_proc where proname = '_galat'`))
      .rows.map((r) => r.f);
    for (const perintah of [
      'create role pemilik_prod nologin nosuperuser bypassrls',
      'grant usage on schema public to pemilik_prod',
      // auth.uid() dipakai _siswa_wajib; postgres di Supabase juga punya akses ini
      'grant usage on schema auth to pemilik_prod',
      'grant execute on all functions in schema auth to pemilik_prod',
      'grant select on public.soal, public.percobaan_jawaban, public.sesi_kuis, public.siswa to pemilik_prod',
      'alter table public.penjelasan_siswa owner to pemilik_prod',
      'alter function public.simpan_penjelasan(uuid, text) owner to pemilik_prod',
      'alter function public._siswa_wajib() owner to pemilik_prod',
      ...fungsiGalat.map((f) => `alter function ${f} owner to pemilik_prod`),
    ]) await dbProd.query(perintah);
    siswa = await buatSiswa(dbProd, { nama: 'Eka' });
    idSoal = await tambahSoalLatihan(dbProd, 'F11-PROD-01');
  }, 60000);

  test('kondisi meniru production: pemilik bukan superuser, BYPASSRLS, RLS tidak FORCE, EXECUTE tidak berubah', async () => {
    await sebagaiAdmin(dbProd);
    const { rows: [k] } = await dbProd.query(
      `select pg_get_userbyid(p.proowner) as pemilik_fungsi, pg_get_userbyid(c.relowner) as pemilik_tabel,
              r.rolsuper, r.rolbypassrls, c.relrowsecurity, c.relforcerowsecurity,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') as exec_siswa,
              has_function_privilege('anon', p.oid, 'EXECUTE') as exec_anon,
              has_table_privilege('authenticated', c.oid, 'INSERT') as ins_siswa,
              has_table_privilege('authenticated', c.oid, 'SELECT') as sel_siswa
       from pg_proc p, pg_class c join pg_roles r on r.oid = c.relowner
       where p.oid = 'public.simpan_penjelasan(uuid,text)'::regprocedure and c.oid = 'public.penjelasan_siswa'::regclass`,
    );
    expect(k).toEqual({
      pemilik_fungsi: 'pemilik_prod', pemilik_tabel: 'pemilik_prod', rolsuper: false, rolbypassrls: true,
      relrowsecurity: true, relforcerowsecurity: false, exec_siswa: true, exec_anon: false, ins_siswa: false, sel_siswa: true,
    });
  });

  test('RPC menolak sebelum soal dijawab benar, lalu menyimpan setelah benar dengan siswa_id yang benar', async () => {
    await expect(rpcSebagai(dbProd, siswa, 'simpan_penjelasan', { p_soal_id: idSoal, p_isi: 'Belum benar.' }))
      .rejects.toThrow(/INPUT_TIDAK_VALID/);
    await rpcSebagai(dbProd, siswa, 'periksa_jawaban', {
      p_soal_id: idSoal, p_jawaban: 80000, p_jumlah_petunjuk: 0, p_durasi_detik: 12, p_sesi_kuis_id: null,
    });
    expect(await rpcSebagai(dbProd, siswa, 'simpan_penjelasan', { p_soal_id: idSoal, p_isi: 'Lewat RPC production.' }))
      .toEqual({ ok: true });
    await sebagaiAdmin(dbProd);
    const { rows } = await dbProd.query('select siswa_id, isi from public.penjelasan_siswa');
    expect(rows).toEqual([{ siswa_id: siswa.siswaId, isi: 'Lewat RPC production.' }]);
  });

  test('INSERT langsung oleh authenticated tetap ditolak; SELECT milik sendiri tetap berhasil', async () => {
    await sebagai(dbProd, siswa.authId);
    await expect(dbProd.query(
      `insert into public.penjelasan_siswa (siswa_id, soal_id, isi) values ($1, $2, 'langsung')`, [siswa.siswaId, idSoal],
    )).rejects.toThrow(/permission denied/);
    const { rows } = await dbProd.query('select isi from public.penjelasan_siswa where soal_id = $1', [idSoal]);
    expect(rows.map((r) => r.isi)).toEqual(['Lewat RPC production.']);
    await sebagaiAdmin(dbProd);
  });
});

describe('Kunci jawaban tidak bisa dibaca langsung (AGENTS.md §7)', () => {
  test.each(['soal', 'kisi_kisi_kuis', 'sesi_kuis_soal', 'status_masuk', 'reset_pin', 'percobaan_masuk'])(
    'siswa tidak bisa SELECT tabel %s',
    async (tabel) => {
      await sebagai(db, rani.authId);
      await expect(db.query(`select * from public.${tabel}`)).rejects.toThrow(/permission denied/);
      await sebagaiAdmin(db);
    },
  );
});

describe('Batasan tabel soal (KF-14, KF-15, KF-18, KF-19)', () => {
  test('soal latihan pilihan ganda ditolak database', async () => {
    await sebagaiAdmin(db);
    const opsiSah = JSON.stringify([
      { id: 'o1', teks: 'a', kunci: true }, { id: 'o2', teks: 'b', kunci: false },
      { id: 'o3', teks: 'c', kunci: false }, { id: 'o4', teks: 'd', kunci: false },
    ]);
    await expect(
      db.query(`insert into public.soal (kode, sub_materi, tingkat, bank, bentuk, opsi, teks_soal, ditanya,
                  satuan_jawaban, petunjuk)
                values ('X-1', 'M1', 1, 'latihan', 'pilihan_ganda', $1, 't', 'bunga', 'rupiah', '["a","b","c"]')`,
        [opsiSah]),
    ).rejects.toThrow(/soal_latihan_isian_tanpa_kategori/);
  });

  test('soal kuis tanpa kategori ditolak', async () => {
    await expect(
      db.query(`insert into public.soal (kode, sub_materi, tingkat, bank, bentuk, teks_soal, ditanya,
                  satuan_jawaban, jawaban, toleransi)
                values ('X-2', 'M1', 1, 'kuis', 'isian', 't', 'bunga', 'rupiah', 1, 1)`),
    ).rejects.toThrow(/soal_kuis_punya_kategori/);
  });

  test('soal kuis dengan petunjuk ditolak (kuis tanpa petunjuk)', async () => {
    await expect(
      db.query(`insert into public.soal (kode, sub_materi, tingkat, bank, bentuk, kategori_kuis, teks_soal,
                  ditanya, satuan_jawaban, jawaban, toleransi, petunjuk)
                values ('X-3', 'M1', 1, 'kuis', 'isian', 'konsep', 't', 'bunga', 'rupiah', 1, 1, '["a","b","c"]')`),
    ).rejects.toThrow(/soal_kuis_tanpa_petunjuk/);
  });

  test('soal latihan tanpa 3 petunjuk ditolak', async () => {
    await expect(
      db.query(`insert into public.soal (kode, sub_materi, tingkat, bank, bentuk, teks_soal, ditanya,
                  satuan_jawaban, jawaban, toleransi, petunjuk)
                values ('X-4', 'M1', 1, 'latihan', 'isian', 't', 'bunga', 'rupiah', 1, 1, '["a","b"]')`),
    ).rejects.toThrow(/soal_latihan_tiga_petunjuk/);
  });

  test('pilihan ganda dengan dua kunci ditolak pemicu', async () => {
    const opsi = JSON.stringify([
      { id: 'o1', teks: 'a', kunci: true }, { id: 'o2', teks: 'b', kunci: true },
      { id: 'o3', teks: 'c', kunci: false }, { id: 'o4', teks: 'd', kunci: false },
    ]);
    await expect(
      db.query(`insert into public.soal (kode, sub_materi, tingkat, bank, bentuk, opsi, kategori_kuis,
                  teks_soal, ditanya, satuan_jawaban)
                values ('X-5', 'M1', 1, 'kuis', 'pilihan_ganda', $1, 'konsep', 't', 'bunga', 'rupiah')`, [opsi]),
    ).rejects.toThrow(/tepat satu opsi kunci/);
  });

  test('isian tanpa toleransi ditolak (KF-19)', async () => {
    await expect(
      db.query(`insert into public.soal (kode, sub_materi, tingkat, bank, bentuk, teks_soal, ditanya,
                  satuan_jawaban, jawaban, petunjuk)
                values ('X-6', 'M1', 1, 'latihan', 'isian', 't', 'bunga', 'rupiah', 1, '["a","b","c"]')`),
    ).rejects.toThrow(/soal_isian_punya_kunci/);
  });
});

describe('Kisi-kisi kuis (KF-21, KF-12, KF-10)', () => {
  test('20 nomor: 15 pilihan ganda + 5 isian, tingkat 6/10/4, submateri 3/5/4/4/2/2', async () => {
    await sebagaiAdmin(db);
    const { rows } = await db.query('select * from public.kisi_kisi_kuis order by nomor');
    expect(rows).toHaveLength(20);
    const hitung = (kolom) =>
      rows.reduce((acc, r) => ({ ...acc, [r[kolom]]: (acc[r[kolom]] ?? 0) + 1 }), {});
    expect(hitung('bentuk')).toEqual({ pilihan_ganda: 15, isian: 5 });
    expect(hitung('tingkat')).toEqual({ 1: 6, 2: 10, 3: 4 });
    expect(hitung('kategori_kuis')).toEqual({
      konsep: 3, besar_bunga: 5, tabungan_akhir: 4, modal_suku_bunga: 4, lama_menabung: 2, penerapan: 2,
    });
  });
});
