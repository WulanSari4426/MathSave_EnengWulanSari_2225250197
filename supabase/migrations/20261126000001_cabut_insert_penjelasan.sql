-- Lanora — F-11: tutup INSERT langsung ke penjelasan_siswa (audit keamanan 26 November 2026).
--
-- Masalah: migrasi 20261112000002 memberi authenticated hak INSERT langsung dan kebijakan
-- penjelasan_tambah_milik_sendiri. Siswa bisa memanggil REST /rest/v1/penjelasan_siswa langsung
-- dan melewati aturan "soal sudah pernah dijawab benar" yang dijaga RPC simpan_penjelasan.
--
-- Sesudah migrasi ini:
--   - Siswa HANYA bisa menambah penjelasan lewat RPC simpan_penjelasan. RPC itu SECURITY DEFINER
--     milik postgres (pemilik tabel), jadi tetap bisa INSERT tanpa hak INSERT authenticated.
--   - SELECT milik sendiri (kebijakan penjelasan_baca_milik_sendiri, ambilPenjelasanSaya) tetap.
--   - anon dan PUBLIC tetap tanpa hak apa pun. Tidak ada hak baru untuk siapa pun.
--
-- Migrasi ini tidak membuat atau mengubah fungsi, sehingga hak EXECUTE RPC tidak disentuh
-- (keputusan pengembang 26 November 2026). Tidak mengubah data, tabel, atau migrasi sebelumnya.

-- 1. Cabut INSERT langsung dari authenticated. Hak SELECT dari migrasi …0002 tetap.
revoke insert on public.penjelasan_siswa from authenticated;

-- 2. Hapus kebijakan INSERT milik sendiri. Kebijakan penjelasan_baca_milik_sendiri tidak disentuh.
drop policy if exists penjelasan_tambah_milik_sendiri on public.penjelasan_siswa;

-- 3. anon dan PUBLIC tetap tanpa hak tabel (tidak memberi akses baru; aman dijalankan ulang).
revoke all on public.penjelasan_siswa from anon, public;
