[README-noodle-cooling-predictor.md](https://github.com/user-attachments/files/36632536/README-noodle-cooling-predictor.md)
# Noodle Cooling Predictor

**Noodle Cooling Predictor** adalah prototipe aplikasi web untuk mencatat perubahan suhu mi atau objek panas dari waktu ke waktu, membangun model pendinginan menggunakan **Hukum Pendinginan Newton**, dan memperkirakan kapan suhu target tercapai.

> **Status:** Prototype v1.1 — model matematika tersedia, tetapi belum divalidasi secara independen menggunakan eksperimen mi.

## Fitur

- **Pengaturan eksperimen** — isi nama eksperimen, suhu awal, suhu ruangan, suhu target, dan metode estimasi parameter.
- **Timer pengamatan** — mulai, jeda, lanjutkan, dan reset timer. Waktu pengamatan dicatat berdasarkan timer.
- **Pencatatan suhu** — tambah pengamatan, lalu edit atau hapus pembacaan yang sudah dicatat. Suhu dapat dimasukkan hingga empat angka desimal.
- **Prediksi suhu** — tampilkan kurva pengukuran aktual, kurva model, suhu target, perkiraan waktu target, dan status pendinginan.
- **Perbandingan model** — bandingkan Linear Regression dan Nonlinear Least Squares (NLS), termasuk nilai MAE dan RMSE.
- **Ekspor CSV** — unduh data pengamatan aktual dan kurva prediksi beserta informasi parameter eksperimen.

## Teknologi

- HTML5
- CSS3
- JavaScript ES Modules (JavaScript native, tanpa framework)
- SVG untuk visualisasi grafik
- `sessionStorage` untuk menyimpan sesi pada tab browser yang sedang digunakan

Tidak diperlukan instalasi package melalui npm untuk menjalankan versi yang ada di repositori ini. Bundle ini tidak menyertakan backend, `package.json`, atau skrip build.

## Menjalankan aplikasi

Karena aplikasi menggunakan JavaScript ES Modules, jalankan melalui server web lokal. Jangan membuka `index.html` langsung dengan skema `file://`.

### Menggunakan Python

1. Ekstrak ZIP proyek.
2. Buka terminal pada folder proyek yang berisi `index.html`.
3. Jalankan perintah berikut:

   **Windows:**
   ```powershell
   py -m http.server 8000
   ```

   **macOS / Linux:**
   ```bash
   python3 -m http.server 8000
   ```

4. Buka alamat berikut di browser:

   ```text
   http://localhost:8000
   ```

5. Untuk menghentikan server, kembali ke terminal lalu tekan `Ctrl + C`.

### Alternatif: Visual Studio Code

Buka folder proyek di Visual Studio Code, jalankan folder tersebut menggunakan ekstensi **Live Server**, lalu buka alamat lokal yang diberikan ekstensi.

Gunakan browser modern dengan JavaScript aktif. Beberapa font pada antarmuka dimuat dari Google Fonts sehingga koneksi internet diperlukan agar font eksternal tersebut tampil.

## Alur penggunaan

1. Buka halaman **Home**, lalu pilih **Chill it** atau **New experiment**.
2. Pada halaman **Setup**, masukkan nama eksperimen, suhu awal (`T₀`), suhu ruangan (`Tₐ`), dan suhu target. Pilih NLS, Linear Regression, atau perbandingan kedua metode.
3. Lanjutkan ke halaman **Measurement**, mulai timer, lalu catat suhu aktual dari termometer. Ulangi pengukuran pada waktu yang berbeda.
4. Setelah memenuhi jumlah minimum pengamatan, buka **Prediction** untuk melihat hasil estimasi dan grafik.
5. Buka **Model analysis** untuk membandingkan hasil kedua metode. Data grafik juga dapat diekspor melalui tombol unduh pada halaman Prediction.

### Ketentuan data pengamatan

- Minimal **3 pengamatan setelah waktu awal** (`t > 0`) diperlukan untuk estimasi model.
- Waktu pengamatan harus meningkat dan tidak boleh duplikat.
- Suhu setiap pengamatan harus lebih tinggi daripada suhu ruangan dan lebih rendah daripada suhu awal.
- Suhu target harus berada di antara suhu ruangan dan suhu awal.
- Waktu dicatat otomatis oleh timer dan ditampilkan dalam menit pada perhitungan model.
- Pengamatan awal pada `t = 0` berasal dari suhu awal yang dimasukkan pada halaman Setup.

Jika suhu target sudah tercatat tercapai pada pengamatan aktual, pengamatan pertama yang mencapai atau melewati target dan pengamatan setelahnya tidak digunakan untuk fitting forecast. Data tersebut tetap ditampilkan sebagai konteks/evaluasi.

## Dasar matematis

Aplikasi menggunakan bentuk Hukum Pendinginan Newton:

\[
T(t) = T_a + (T_0 - T_a)e^{-kt}
\]

Keterangan:

- `T(t)` — suhu objek pada waktu `t` (°C).
- `T₀` — suhu awal objek pada `t = 0` (°C).
- `Tₐ` — suhu lingkungan (°C), diasumsikan konstan selama eksperimen.
- `k` — konstanta pendinginan (menit⁻¹).
- `t` — waktu sejak timer dimulai (menit).

### Metode estimasi konstanta pendinginan

**1. Linear Regression**

Persamaan Newton ditransformasikan secara logaritmik:

\[
y_i = \ln\left(\frac{T_i-T_a}{T_0-T_a}\right)
\]

Kemudian kemiringan garis melalui titik asal digunakan untuk memperoleh:

\[
k = -\frac{\sum_i t_i y_i}{\sum_i t_i^2}
\]

**2. Nonlinear Least Squares (NLS)**

NLS mencari nilai `k` positif yang meminimalkan jumlah kuadrat selisih antara suhu aktual dan suhu hasil model:

\[
SSE(k)=\sum_i\left[T_i-\left(T_a+(T_0-T_a)e^{-kt_i}\right)\right]^2
\]

Implementasi melakukan pencarian numerik pada ruang `log(k)` dan menyempurnakan rentang minimum menggunakan golden-section search.

### Perkiraan waktu mencapai suhu target

Setelah `k` diperoleh, perkiraan waktu untuk mencapai suhu target dihitung dengan:

\[
t_{target}=-\frac{1}{k}\ln\left(\frac{T_{target}-T_a}{T_0-T_a}\right)
\]

Aplikasi juga menghitung metrik kesalahan fitting:

- **MAE** — rata-rata nilai absolut residual.
- **RMSE** — akar dari rata-rata kuadrat residual.
- **Residual bertanda** pada tabel pengamatan dihitung sebagai suhu aktual dikurangi suhu prediksi.

Nilai MAE dan RMSE pada halaman analisis merupakan metrik kecocokan terhadap data yang digunakan untuk fitting (*in-sample*), bukan bukti akurasi pada eksperimen baru.

## Struktur folder

```text
noodle-cooling-site/
├── index.html
├── app.js
├── styles.css
├── home.css
├── setup.css
├── src/
│   ├── coolingModel.js
│   ├── measurementManagement.js
│   └── temperatureDataset.js
└── assets/
    ├── background/
    ├── chill-it/
    ├── fonts/
    ├── home/
    └── measurement/
```

### Berkas JavaScript utama

- `app.js` — navigasi halaman, state aplikasi, timer, pengelolaan sesi/pengamatan, tampilan prediksi, grafik, dan ekspor CSV.
- `src/coolingModel.js` — validasi data, prediksi suhu, estimasi konstanta Linear dan NLS, metrik error, serta perhitungan waktu target.
- `src/measurementManagement.js` — parsing suhu serta fungsi edit dan hapus pengamatan.
- `src/temperatureDataset.js` — identifikasi pengamatan pertama yang mencapai suhu target dan pemilihan data yang digunakan untuk fitting forecast.

## Penyimpanan data

Sesi eksperimen disimpan menggunakan `sessionStorage` pada tab browser yang sedang digunakan. Sesi dapat dipulihkan ketika halaman dimuat ulang dalam tab yang sama, tetapi bukan penyimpanan permanen, sinkronisasi cloud, atau basis data. Menutup tab dapat mengakhiri sesi penyimpanan tersebut. Ekspor CSV disediakan sebagai cara menyimpan salinan data eksperimen.

Proyek ini tidak menyertakan dataset eksperimen bawaan. Pengguna perlu memasukkan pengukuran aktual sendiri melalui halaman Measurement.

## Asumsi dan batasan

Model ini merupakan pendekatan matematis sederhana, bukan simulasi lengkap seluruh proses perpindahan panas. Implementasi mengasumsikan bahwa:

1. Suhu lingkungan relatif konstan selama satu sesi.
2. Objek direpresentasikan dengan satu nilai suhu yang dianggap seragam.
3. Konstanta pendinginan `k` tetap untuk satu sesi.
4. Pengaruh penguapan dan gradien suhu di dalam objek tidak dimodelkan secara terpisah.

Prototipe ini belum membuktikan bahwa model telah tervalidasi untuk semua jenis mi, wadah, volume, atau kondisi lingkungan. Hasil prediksi bergantung pada kualitas dan jumlah pengamatan yang dimasukkan. Aplikasi hanya memperkirakan tren suhu dan waktu; aplikasi **tidak menentukan keamanan makanan untuk dikonsumsi**. Gunakan termometer untuk memeriksa suhu aktual dan ikuti panduan keamanan pangan yang berlaku.

## Atribusi font

Antarmuka memuat sejumlah font dari Google Fonts. Berkas font lokal **Sensei Medium** dicantumkan di antarmuka sebagai karya Ezeqviel Ergo melalui Web Free Fonts dengan lisensi **Creative Commons Attribution 4.0 (CC BY 4.0)**:

- [Web Free Fonts](http://www.webfontfree.com)
- [Creative Commons CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Periksa lisensi masing-masing aset visual sebelum mendistribusikan ulang atau menggunakannya di luar konteks proyek ini.
