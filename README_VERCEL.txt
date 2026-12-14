RENEWALPRO — VERCEL STATIC DEPLOYMENT
=====================================

Isi folder:
- index.html: dashboard dengan seluruh CSS sudah ditanam langsung di dalam tag <style>.
- config.js: Project URL dan Supabase Publishable/anon key.
- assets/app.js: logika aplikasi (login, data, renewal, status, export).
- supabase_schema.sql: schema, function, dan RLS Supabase.

TIDAK ADA FILE CSS TERPISAH
---------------------------
Semua CSS sudah berada di index.html. File assets/style.css tidak diperlukan.

PERSIAPAN SUPABASE
------------------
Jika database belum disiapkan:
1. Buka Supabase Dashboard > SQL Editor.
2. Jalankan seluruh isi supabase_schema.sql.
3. Buat admin melalui Authentication > Users.
4. Daftarkan user ke public.admins dengan query (ganti email):

   insert into public.admins (user_id)
   select id from auth.users
   where email = 'admin@email.com'
   on conflict (user_id) do nothing;

KONFIGURASI APLIKASI
--------------------
1. Buka config.js.
2. Isi supabaseUrl dengan Project URL.
3. Isi supabaseKey dengan Publishable Key (atau anon public key lama).
4. Jangan pernah memasukkan Secret Key atau service_role key ke browser.

DEPLOY KE VERCEL
----------------
Cara A — lewat GitHub:
1. Ekstrak folder ini.
2. Buat repository GitHub baru.
3. Upload seluruh isi folder ini ke root repository (index.html harus berada di root).
4. Buka https://vercel.com/ dan login.
5. Klik Add New > Project.
6. Import repository GitHub tersebut.
7. Framework Preset: Other.
8. Build Command: kosongkan / None.
9. Output Directory: . (titik), jika diminta.
10. Klik Deploy.

Cara B — Vercel CLI:
1. Instal Node.js dan Vercel CLI.
2. Buka terminal di folder ini.
3. Jalankan: npx vercel
4. Ikuti pertanyaan konfigurasi. Pilih Other dan jangan isi build command.
5. Untuk produksi jalankan: npx vercel --prod

PENTING
-------
- File index.html harus berada di root project.
- Jangan hapus folder assets karena app.js masih digunakan dari sana.
- config.js harus berada sejajar dengan index.html.
- Supabase Publishable/anon key memang digunakan di browser; keamanan data wajib
  dijaga dengan RLS dan policy yang benar. Jangan masukkan Secret/service_role key.
- Setelah deploy, buka URL Vercel dan login dengan akun admin.
- Tombol Suspend/Aktifkan saat ini hanya mengubah status di database Supabase,
  bukan mematikan layanan pada provider hosting.
- Nominal sudah diformat dengan pemisah ribuan Indonesia, contoh Rp1.500.000.
