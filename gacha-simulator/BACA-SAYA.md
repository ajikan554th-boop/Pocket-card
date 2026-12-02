# Photo Pack: gacha simulator foto pribadi

Buka pack berisi 5 kartu, balik satu per satu, dan lengkapi koleksimu.
Kartunya diambil dari foto-foto di folder `cards`.

## Cara menjalankan

**Windows:** klik dua kali `Mulai-Windows.bat`. Browser terbuka sendiri.
Jendela hitam yang muncul adalah servernya; tutup jendela itu untuk berhenti.
Kalau Windows menampilkan peringatan SmartScreen, pilih *More info > Run anyway*
(file .exe ini dibuat dari `src-go/main.go`, kodenya terbuka dan bisa kamu baca).

**Mac / Linux:** jalankan `Mulai-Mac-Linux.command` (butuh Python 3) atau
`python3 server.py`.

Jangan buka `index.html` langsung dengan klik dua kali; app perlu servernya
untuk membaca folder `cards`.

## Melihat kartu lebih detail
Klik kartu di Koleksi (atau di ringkasan setelah buka pack) untuk membuka viewer.

| Aksi | Cara |
|------|------|
| Zoom in / out | Scroll mouse (zoom mengikuti posisi kursor), tombol + dan -, atau slider |
| Geser | Seret dengan mouse saat sedang di-zoom |
| Zoom cepat | Klik dua kali (klik dua kali lagi untuk kembali) |
| Reset | Tombol Reset atau tombol `0` |
| Kartu sebelum / sesudah | Panah di layar atau tombol panah keyboard |
| Foto asli | Tombol "Foto asli": tampilkan foto tanpa bingkai, dengan ukuran pikselnya. Tombol `1:1` menampilkan 1 piksel foto = 1 piksel layar |
| Tutup | Tombol X atau `Esc` |

Zoom bisa dari 40% sampai 1200%. Di layar sentuh, cubit untuk zoom.
Ketajaman saat zoom dibatasi resolusi foto aslimu.

## Menambah kartu
Taruh foto ke folder `cards`. Selesai. Aturan kelangkaan dan nama ada di
`cards/BACA-SAYA.txt`.

## Mengatur game
`config.json`: judul, nama pack, jumlah kartu per pack, dan peluang tiap
kelangkaan. Slot 1-3 memakai `ratesEarly`, slot 4 dan seterusnya memakai
`ratesLate` (seperti pack asli). Angkanya berupa bobot, bukan persen.

| Kode | Nama    | Tanda      |
|------|---------|------------|
| C    | Biasa   | 1 berlian  |
| U    | Bagus   | 2 berlian  |
| R    | Langka  | 3 berlian  |
| SR   | Super   | bintang    |
| UR   | Legenda | mahkota    |

## Progres tersimpan di mana?
`save.json` di folder app. Hapus file itu (atau tombol "Hapus semua progres"
di tab Koleksi) untuk mulai dari awal. Kartu dikenali dari nama file, jadi
kalau kamu mengganti nama file, kartunya dianggap kartu baru.

## Tips
- Foto langsung dari HP ukurannya besar. Kalau koleksi mulai terasa berat,
  kecilkan foto ke sekitar 1200 px.
- Kamu bisa mengubah tampilan lewat `web/style.css` dan logika lewat `web/app.js`.

## Build ulang .exe (opsional)
Butuh Go: `cd src-go` lalu
`GOOS=windows GOARCH=amd64 go build -o ../gacha-windows.exe .`
