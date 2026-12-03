# 🎬 Codepall AI Studio

**Codepall AI Studio** adalah studio pembuatan video berbasis AI prosedural yang dioptimalkan khusus untuk berjalan secara lokal di **Android (Termux + PRoot Debian ARM64)** maupun VPS Linux standar. 

Engine ini menggunakan `ffmpeg`, `rsvg-convert`, `edge-tts`, dan `yt-dlp` untuk menghasilkan video sinematik, lirik musik kinetik VSCode, dan video edukasi berbasis SVG secara prosedural tanpa ketergantungan pada Chromium/Puppeteer lokal.

---

## 📋 Panduan Instalasi dari Nol (Termux Baru)

Ikuti langkah-langkah *copy-paste* berikut secara berurutan apabila Anda baru saja menginstal aplikasi **Termux** dari awal.

### 1. Setup Dasar Termux & Izin Penyimpanan
Jalankan perintah ini di layar awal Termux (sebelum masuk ke Linux):

```bash
pkg update && pkg upgrade -y
termux-setup-storage
pkg install proot-distro git wget curl -y
```
> *Catatan: Ketuk **Allow / Izinkan** pada pop-up izin akses penyimpanan internal yang muncul di layar.*

---

### 2. Instalasi Lingkungan Linux Debian (PRoot)
Pasang dan masuk ke distro Debian untuk menjalankan seluruh dependensi backend dan rendering:

```bash
proot-distro install debian
proot-distro login debian --shared-tmp
```

---

### 3. Instalasi Dependensi Sistem & Tools Rendering
Setelah berada di dalam terminal Debian (`root@localhost`), instal seluruh paket utama yang dibutuhkan:

```bash
apt update && apt upgrade -y
apt install -y \
  git \
  curl \
  wget \
  unzip \
  ffmpeg \
  python3 \
  python3-pip \
  nodejs \
  npm \
  librsvg2-bin \
  fonts-dejavu-core \
  fonts-noto-color-emoji

pip3 install --break-system-packages edge-tts yt-dlp
```

---

### 4. Clone Repositori & Setup Proyek
Unduh kode sumber **Codepall AI Studio** dari GitHub dan siapkan struktur direktorinya:

```bash
cd /root
git clone https://github.com/USERNAME_GITHUB_ANDA/codepall-ai-studio.git ai-video-studio
cd /root/ai-video-studio

# Instal modul Node.js
npm install

# Buat direktori penyimpanan & output wajib
mkdir -p public/style-previews data uploads outputs /sdcard/Movies/Codepall-AI-Studio

# Inisialisasi database proyek jika belum ada
if [ ! -f "data/projects.json" ]; then
  echo "[]" > data/projects.json
fi
```
> *(Ganti `USERNAME_GITHUB_ANDA/codepall-ai-studio.git` dengan URL repositori GitHub Anda).*

---

### 5. Verifikasi Instalasi
Pastikan seluruh komponen utama terdeteksi dengan baik:

```bash
ffmpeg -version | head -n 1
ffprobe -version | head -n 1
rsvg-convert --version
node -v
python3 --version
edge-tts --version
yt-dlp --version
```

---

## ▶️ Menjalankan Codepall AI Studio

### Menjalankan Secara Normal (Di dalam PRoot Debian)
```bash
cd /root/ai-video-studio
node secure-gateway.mjs
```

### Perintah Satu Baris (Dari Halaman Awal Termux)
Gunakan perintah cepat ini setiap kali Anda baru membuka aplikasi Termux untuk langsung menjalankan server AI Studio:

```bash
proot-distro login debian --shared-tmp -- bash -c "cd /root/ai-video-studio && node secure-gateway.mjs"
```

---

## 📂 Struktur Direktori Proyek

```text
/root/ai-video-studio/
├── public/                 # Antarmuka Web UI (index.html, login.html, style-previews/)
├── scripts/                # Skrip utilitas sistem (setup-local-tls.mjs, dll.)
├── data/                   # Database proyek (projects.json)
├── uploads/                # Direktori aset media unggahan pengguna
├── outputs/                # Workspace render sementara & hasil render versi (*_vN.mp4)
├── secure-gateway.mjs      # Server utama & gerbang keamanan lokal/LAN
├── render-visuals.mjs      # Engine perender frame SVG & komposisi visual
├── render-profile.mjs      # Konfigurasi profil kecepatan & encoder FFmpeg
├── scene-fixes.mjs         # Normalisasi & perbaikan otomatis kode adegan
├── tts_expr.py             # Modul sintesis suara neural (edge-tts)
└── lemo_styles.json        # Katalog 100 gaya visual studio
```

---

## ⚙️ Standar Teknis & Aturan Kerja
1. **Tanpa Chromium/Puppeteer:** Seluruh grafis overlay dan animasi dirender secara prosedural melalui SVG menggunakan `rsvg-convert` dan filter bawaan FFmpeg untuk menghindari error pustaka `libglib-2.0.so.0` di lingkungan Android ARM64.
2. **Keamanan File & Versioning:** Proses render selalu diarahkan ke file sementara (`temp_out.mp4`), divalidasi integritasnya dengan `ffprobe`, lalu diekspor ke `/sdcard/Movies/Codepall-AI-Studio/` dengan format penamaan `*_vN.mp4` agar tidak menimpa hasil render sebelumnya.