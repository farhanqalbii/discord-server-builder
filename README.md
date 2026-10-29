# 🏗️ Discord Server Builder Bot

Bot Discord profesional berbasis **Node.js** dan **discord.js v14** (CommonJS) yang dirancang untuk membangun dan menyusun struktur server Discord (kategori, channel, role, dan permission) secara instan, rapi, aman, dan non-destruktif melalui slash commands interaktif, lengkap dengan sistem **Onboarding & Role Gate**, **Pemilihan Role Identitas Eksklusif**, **Dynamic Server Stats Voice Channels**, **Moderasi (/kick)**, dan **Pesan Otomatis Welcome & Goodbye**.

---

## 🌟 Fitur Utama

### 1. ☕ Template Server Friends & Hangout
Template server pertemanan modern dan terstruktur dengan permission rapi:
- **📌 INFORMATION (Onboarding Area):**
  - `👋・welcome`: Tempat bot menyambut anggota baru secara otomatis.
  - `📜・rules`: Tata tertib dan etika komunitas.
  - `🎭・pilih-role`: Panel verifikasi aturan & tombol pemilihan role identitas.
  - `👋・goodbye`: Tempat bot menyampaikan pesan perpisahan saat anggota keluar.
- **📊 SERVER STATS (Dynamic Stats):**
  - `👥・members-0` (Total seluruh anggota)
  - `🧑・humans-0` (Jumlah anggota manusia)
  - `🤖・bots-0` (Jumlah bot)
  - `🎙️・in-voice-0` (Jumlah manusia di voice channel)
- **💬 COMMUNITY (Terkunci untuk member belum verifikasi):**
  - `💬・general`, `🙋・introductions`, `😂・memes`, `📸・media`, `🎲・random`
- **🎮 ACTIVITIES (Terkunci untuk member belum verifikasi):**
  - `🎮・gaming`, `🎵・music`, `💡・recommendations`
- **🔊 VOICE LOUNGE (Terkunci untuk member belum verifikasi):**
  - `Chill Room`, `Gaming Room`, `AFK`
- **🔒 STAFF (Khusus Staff):**
  - `staff-chat`, `reports`, `moderation-logs`

---

### 2. 🚪 Sistem Onboarding & Role Verification
- Anggota baru yang bergabung **hanya dapat melihat channel onboarding** (`welcome`, `rules`, `pilih-role`, `goodbye`).
- Kategori **COMMUNITY**, **ACTIVITIES**, dan **VOICE LOUNGE** terkunci dari `@everyone`.
- Di channel `🎭・pilih-role`, tersedia panel **"Sebelum Masuk, Kenalan Dulu! 🎉"** dengan tombol **`✅ Setuju & Buka Akses`**.
- Ketika tombol ditekan, bot memvalidasi keanggotaan dan memberikan role akses **`Member`**, membuka seluruh kategori komunitas.
- Bot **TIDAK** memberikan role akses secara otomatis saat member baru join, melainkan wajib melalui tombol persetujuan aturan.

---

### 3. 🎭 Pemilihan Role Identitas Anggota (Hanya 2 Pilihan Eksklusif)
Setelah memperoleh role akses `Member`, anggota dapat memilih role identitas di panel bawah pada `🎭・pilih-role`:
1. **`Male`** (♂️)
2. **`Female`** (♀️)

**Ketentuan:**
- Pilihan identitas komunitas resmi terdiri dari role **`Male`** dan **`Female`** (kompatibel ke belakang dengan role lama `wong ireng jembuden`).
- Kedua role bersifat **saling eksklusif** (hanya bisa memilih salah satu pada satu waktu).
- Jika anggota beralih dari satu pilihan ke pilihan lain, bot akan melepas pilihan lama dan memasang pilihan baru.
- Mengganti pilihan role **TIDAK AKAN** menghapus role akses `Member`.
- Anggota yang belum menekan tombol persetujuan aturan tidak dapat memilih role identitas ini.

---

### 4. 📊 Dynamic Server Stats Voice Channels
- Menghitung dan memperbarui angka aktual server pada nama channel voice terkunci:
  - `👥・members-N`
  - `🧑・humans-N`
  - `🤖・bots-N`
  - `🎙️・in-voice-N`
- Konsistensi matematika ketat: `Total Member = Manusia + Bot`.
- Mekanisme update otomatis melalui event `guildMemberAdd`, `guildMemberRemove`, `voiceStateUpdate`, saat startup, serta sync berkala 10 menit.
- Dilengkapi sistem **debounce / rate-limit safe** (jeda aman 10–15 detik) untuk mematuhi aturan Discord API (maksimal 2 edit nama channel per 10 menit).
- ID channel disimpan secara persisten di `data/stats-config.json` per server, sehingga aman dari duplikasi channel saat bot restart.

---

### 5. 🛡️ Sistem Moderasi Aman (`/kick`)
- Hanya dapat digunakan oleh Administrator dan Moderator yang berwenang.
- Menghormati hierarki role Discord: tidak dapat mengeluarkan Server Owner, bot itu sendiri, atau target yang posisinya setara atau lebih tinggi dari pelaksana maupun bot.
- Mengirim pemberitahuan DM yang sopan kepada target sebelum dikeluarkan (jika DM terbuka).
- Mencatat rekam jejak secara otomatis ke `#moderation-logs` (nama target, pelaksana, alasan, dan waktu).
- Respons konfirmasi bersifat rahasia (*ephemeral*).

---

### 6. 👋 Pesan Otomatis Welcome & Goodbye
- **Welcome Member Baru:** Mengirimkan embed ramah ke `#welcome`, menyebutkan mention anggota, nama server, avatar, jumlah member, serta instruksi membaca `#rules` dan membuka `#pilih-role` untuk membuka akses komunitas.
- **Goodbye Member Keluar:** Mengirimkan pesan santun ke `#goodbye` tanpa berasumsi atau mengarang alasan keluar.
- Dilengkapi deduplikasi event untuk mencegah pesan terkirim ganda.

---

## 🛠️ Daftar 19 Slash Commands

| Perintah | Deskripsi | Hak Akses |
|---|---|---|
| `/setup` | Panel interaktif untuk membangun server dengan pilihan template | Administrator |
| `/build-preview` | Melihat rencana pembuatan channel/role template tanpa mengubah server | Administrator |
| `/build-cancel` | Membatalkan proses pembangunan server yang sedang aktif | Administrator |
| `/role-gate-setup` | Menyiapkan sistem onboarding, mengunci kategori, dan memasang panel | Administrator |
| `/role-gate-preview` | Melihat rencana penguncian kategori komunitas tanpa mengubah izin | Administrator |
| `/role-gate-refresh` | Memperbarui atau memuat ulang panel role gate tanpa membuat duplikat | Administrator |
| `/role-gate-status` | Menampilkan status konfigurasi Role Gate, ID role, channel, & permission | Administrator |
| `/stats` | Menampilkan ringkasan angka statistik aktual server dalam embed | Semua Member |
| `/stats-setup` | Membuat kategori dan channel voice statistik dinamis | Administrator |
| `/stats-refresh` | Memperbarui nama channel statistik secara manual & seketika | Administrator |
| `/stats-disable` | Menonaktifkan pembaruan otomatis statistik dengan konfirmasi | Administrator |
| `/prayer-setup` | Menyiapkan jadwal sholat & pengingat otomatis, atau mengganti daerah kapan saja | Administrator |
| `/prayer-status` | Menampilkan status jadwal sholat, waktu sholat berikutnya, & scheduler (Read-Only) | Administrator |
| `/prayer-refresh` | Memperbarui pesan embed jadwal sholat di channel menggunakan data terbaru | Administrator |
| `/prayer-disable` | Menonaktifkan pengiriman pengingat waktu sholat otomatis dengan konfirmasi | Administrator |
| `/kick` | Mengeluarkan anggota dengan validasi hierarki dan log moderasi | Admin / Moderator |
| `/welcome-setup` | Mengonfigurasi channel welcome dan goodbye secara persisten | Administrator |
| `/welcome-test` | Menguji tampilan pesan welcome dan goodbye secara aman | Administrator |
| `/server-backup` | Menyimpan snapshot struktur server ke file JSON lokal | Administrator |
| `/server-restore` | Memulihkan struktur server dari snapshot backup secara non-destruktif | Administrator |
| `/serverinfo` | Menampilkan informasi lengkap seputar server Discord | Semua Member |
| `/ping` | Memeriksa status latensi koneksi bot dan Discord Gateway | Semua Member |
| `/help` | Menampilkan buku panduan interaktif dan daftar perintah bot | Semua Member |

---

## 📋 Panduan Instalasi & Penggunaan

### 1. Prasyarat Sistem
- **Node.js:** Versi 18 ke atas (Direkomendasikan Node.js v24 atau v20 LTS).
- **npm:** Versi 9 ke atas.
- **Sistem Operasi:** Windows, Linux, atau macOS.

### 2. Memasang Dependensi
Buka folder project di terminal / PowerShell:
```powershell
cd c:\Users\ASUS\Desktop\discord-server-builder
npm.cmd install
```
*(atau `npm install` jika menggunakan terminal Bash/Linux)*

---

### 3. Konfigurasi Variabel Lingkungan (`.env`)
Salin file `.env.example` menjadi `.env` (atau buat file `.env` baru jika belum ada):
```env
DISCORD_TOKEN=masukkan_token_bot_anda_di_sini
CLIENT_ID=masukkan_application_id_anda_di_sini
GUILD_ID=masukkan_server_id_anda_di_sini
```

> [!CAUTION]
> **PENTING: JANGAN PERNAH MEMBAGIKAN TOKEN BOT ANDA!**
> Pastikan file `.env` selalu masuk dalam `.gitignore` dan jangan pernah mengunggahnya ke GitHub atau membagikannya kepada siapa pun.

---

### 4. Pengaturan Izin Bot di Discord Developer Portal

Agar semua fitur berfungsi dengan sempurna, ikuti langkah berikut di [Discord Developer Portal](https://discord.com/developers/applications):

#### A. Mengaktifkan Privileged Gateway Intents (Wajib)
1. Buka aplikasi bot Anda di Discord Developer Portal.
2. Di menu bilah kiri, klik **Bot**.
3. Gulir ke bawah ke bagian **Privileged Gateway Intents**.
4. Aktifkan toggle **SERVER MEMBERS INTENT** (wajib untuk welcome, goodbye, dan kalkulasi statistik akurat).
5. Klik **Save Changes**.

#### B. Mengundang Bot ke Server
1. Di menu bilah kiri, klik **OAuth2** -> **URL Generator**.
2. Pada kotak **SCOPES**, centang:
   - ✅ `bot`
   - ✅ `applications.commands` (wajib agar slash commands muncul)
3. Pada kotak **BOT PERMISSIONS**, centang:
   - ✅ `Manage Roles` (wajib untuk onboarding & verifikasi)
   - ✅ `Manage Channels` (wajib untuk statistik & build server)
   - ✅ `Kick Members` (wajib untuk moderasi /kick)
   - ✅ `View Channels`
   - ✅ `Send Messages`
   - ✅ `Embed Links`
   - ✅ `Read Message History`
   - ✅ `Connect` (wajib untuk channel voice statistik)
4. Salin URL di bagian bawah dan buka di browser untuk mengundang bot ke server Anda.

#### C. Pengaturan Hierarki Role di Discord (Sangat Penting)
Setelah bot masuk ke server Anda:
1. Buka server Discord -> **Server Settings** -> **Roles**.
2. Cari role bot (biasanya bernama sama dengan bot Anda).
3. **Tarik dan geser posisi role bot ke posisi paling atas** (atau setidaknya di atas role `Member`, `Male`, dan `Female`).
4. *Penjelasan:* Discord melarang bot memberikan atau mencabut role yang posisinya sejajar atau lebih tinggi dari role tertinggi yang dimiliki bot.

---

### 5. Mendaftarkan Slash Commands
Jalankan skrip deploy commands untuk mendaftarkan seluruh 19 perintah ke server Discord Anda:
```powershell
node scripts/deploy-commands.js
```
Output sukses:
```text
[SUCCESS] Berhasil mendaftarkan 19 slash commands ke server (GUILD_ID: ...)!
```

---

### 6. Menjalankan Bot
Untuk menjalankan bot:
```powershell
node src/index.js
```
*(Atau gunakan perintah: `npm.cmd start`)*

---

## 🚀 Panduan Setup & Uji Coba Fitur di Discord

### A. Membangun & Merekonsiliasi Template Friends & Hangout (Safe Reconcile Mode)
1. Jalankan `/setup` (atau `/setup template:friends`).
2. Pilih template **Friends & Hangout**.
3. Sistem secara otomatis beroperasi dalam **SAFE RECONCILE MODE**:
   - Memindai seluruh kategori, channel, dan role yang sudah ada di server.
   - Resource yang sudah cocok secara fleksibel (mempertimbangkan emoji, kapitalisasi, dan separator) akan **dipertahankan (reused)**.
   - Hanya kategori, channel, dan role yang **benar-benar belum ada** yang akan dibuat.
   - Jika terdeteksi lebih dari satu channel serupa (*ambiguity*), bot tidak akan membuat channel baru demi mencegah duplikasi dan melaporkannya.
   - **Tidak ada channel, kategori, role, atau permission existing yang dihapus.**

### B. Mengonfigurasi Dynamic Server Stats
1. Jalankan `/stats-setup`.
2. Bot akan membuat atau mendeteksi channel voice statistik: `members-N`, `humans-N`, `bots-N`, dan `in-voice-N`.
3. Jalankan `/stats-refresh` untuk memperbarui angka secara instan.
4. Periksa angka statistik kapan saja dengan `/stats`.

### C. Mengonfigurasi Welcome & Goodbye
1. Jalankan `/welcome-setup`.
2. Pilih channel welcome (misal: `#welcome`) dan goodbye (misal: `#goodbye`).
3. Jalankan `/welcome-test` untuk memastikan pesan tampil rapi di kedua channel.

### D. Mengonfigurasi Role Gate & Onboarding
1. Jalankan `/role-gate-preview` untuk melihat pratinjau kategori yang akan dikunci.
2. Jalankan `/role-gate-setup`.
3. Bot akan menampilkan ringkasan dan meminta konfirmasi via tombol.
4. Tekan **✅ Terapkan Pengaturan**.
5. Bot akan:
   - Mengunci kategori `COMMUNITY`, `ACTIVITIES`, dan `VOICE LOUNGE` dari `@everyone`.
   - Mengizinkan role `Member` untuk melihat dan menggunakan channel tersebut.
   - Memasang panel persetujuan aturan di `#pilih-role`.
   - Memasang panel pemilihan role identitas (`Male` dan `Female`) di `#pilih-role`.
6. Periksa status sistem kapan saja dengan `/role-gate-status`.
7. Jika perlu memperbarui pesan panel tanpa membuat duplikat, gunakan `/role-gate-refresh`.

---

## 🧪 Cara Menguji Sistem Onboarding dari Akun Member Biasa

1. Undang akun kedua (atau teman) yang belum memiliki role apa pun ke server.
2. **Kondisi Awal:**
   - Akun tersebut **hanya dapat melihat** kategori `INFORMATION` (`#welcome`, `#rules`, `#pilih-role`, `#goodbye`) dan nama channel `SERVER STATS`.
   - Kategori `COMMUNITY`, `ACTIVITIES`, dan `VOICE LOUNGE` **tidak terlihat**.
3. **Langkah Verifikasi:**
   - Buka `#pilih-role`.
   - Coba tekan tombol `Male` terlebih dahulu. Bot akan menolak dan memberi tahu bahwa aturan harus disetujui terlebih dahulu.
   - Tekan tombol hijau **`✅ Setuju & Buka Akses`**.
   - Bot memberikan role **`Member`**, dan seketika kategori komunitas terbuka!
4. **Langkah Pemilihan Role:**
   - Tekan tombol **`Male`**. Bot memberikan role tersebut.
   - Coba tekan tombol **`Female`**. Bot mencabut role `Male`, memasang role `Female`, dan memastikan role `Member` tetap utuh.

---

## 🔧 Troubleshooting & Solusi

| Masalah | Penyebab | Solusi |
|---|---|---|
| Error `Missing Access` saat bot mengganti nama channel statistik | Izin `Manage Channels` tidak aktif | Berikan izin `Manage Channels` pada role bot di Server Settings. |
| Angka channel statistik tidak langsung berubah | Terkena Discord Rate Limit | Discord membatasi edit nama channel maksimal 2x per 10 menit. Tunggu debounce bot bekerja otomatis. |
| Error `Masalah Hierarki Role` saat verifikasi atau /kick | Posisi role bot terlalu rendah | Buka **Server Settings -> Roles**, lalu geser role bot ke posisi paling atas di atas role yang dikelola. |
| Welcome tidak terkirim atau statistik tidak menghitung manusia | `Server Members Intent` belum aktif | Buka Discord Developer Portal -> Bot -> Aktifkan toggle **SERVER MEMBERS INTENT** -> Save Changes. |
| Slash commands tidak muncul di Discord | Belum deploy atau salah `GUILD_ID` | Jalankan `node scripts/deploy-commands.js` dan pastikan `GUILD_ID` di `.env` sudah benar. |
| Channel tidak sengaja terhapus manual | ID channel di config menjadi usang | Jalankan `/role-gate-setup` atau `/stats-setup` kembali untuk mendeteksi ulang channel. |

---

## 📁 Struktur Direktori

```text
discord-server-builder/
├── src/
│   ├── builders/
│   │   ├── buildServer.js       # Engine pembuatan channel & role
│   │   ├── permissions.js       # Definisi role standar, CHOICE_ROLES, dan overwrites
│   │   └── templates.js         # Definisi 7 template server
│   ├── commands/
│   │   ├── build-cancel.js      # Batal proses build
│   │   ├── build-preview.js     # Pratinjau struktur template
│   │   ├── help.js              # Panduan seluruh perintah
│   │   ├── kick.js              # Perintah kick berizin & berlog
│   │   ├── ping.js              # Cek latensi bot
│   │   ├── role-gate-preview.js # Pratinjau role gate
│   │   ├── role-gate-refresh.js # Refresh panel onboarding
│   │   ├── role-gate-setup.js   # Setup onboarding & role gate
│   │   ├── role-gate-status.js  # Status konfigurasi role gate
│   │   ├── server-backup.js     # Snapshot struktur server
│   │   ├── server-restore.js    # Pulihkan dari snapshot
│   │   ├── serverinfo.js        # Info & statistik server
│   │   ├── setup.js             # Pembangun server interaktif
│   │   ├── stats-disable.js     # Nonaktifkan auto stats
│   │   ├── stats-refresh.js     # Refresh angka statistik
│   │   ├── stats-setup.js       # Buat channel voice stats
│   │   ├── stats.js             # Tampilkan ringkasan statistik
│   │   ├── welcome-setup.js     # Atur channel welcome & goodbye
│   │   └── welcome-test.js      # Uji coba tampilan pesan
│   ├── events/
│   │   ├── guildMemberAdd.js    # Welcome otomatis & queue stats update
│   │   ├── guildMemberRemove.js # Goodbye otomatis & queue stats update
│   │   ├── interactionCreate.js # Handler slash commands & persistent buttons
│   │   ├── ready.js             # Event online & sync berkala stats
│   │   └── voiceStateUpdate.js  # Voice tracking dynamic stats
│   ├── services/
│   │   ├── roleGateConfig.js    # Penyimpanan persisten role gate
│   │   ├── roleGateService.js   # Panel onboarding & logika role eksklusif
│   │   ├── statsConfig.js       # Penyimpanan persisten stats
│   │   ├── statsService.js      # Kalkulasi stats & rate-limit renames
│   │   ├── welcomeConfig.js     # Penyimpanan persisten welcome & goodbye
│   │   └── welcomeService.js    # Renderer embed welcome/goodbye & pengiriman pesan
│   ├── utils/
│   │   ├── logger.js            # Logging berwarna & sensor token
│   │   └── validation.js        # Validasi env, permission, & batas kapasitas
│   └── index.js                 # Entry point bot
├── scripts/
│   ├── check-syntax.js          # Skrip verifikasi sintaks seluruh file
│   └── deploy-commands.js       # Skrip registrasi slash commands
├── tests/
│   ├── moderationAndWelcome.test.js # Tes kick, hierarchy, welcome/goodbye
│   ├── permissions.test.js      # Tes role hierarchy & permissions
│   ├── roleGate.test.js         # Tes onboarding, role gate & 2 pilihan eksklusif
│   ├── stats.test.js            # Tes kalkulasi stats & debounce
│   ├── templates.test.js        # Tes 7 template server
│   └── validation.test.js       # Tes env & batas kapasitas
├── data/
│   ├── backups/                 # Direktori snapshot backup
│   ├── role-gate-config.json    # Konfigurasi persisten role gate
│   ├── stats-config.json        # Konfigurasi persisten stats channels
│   └── welcome-config.json      # Konfigurasi persisten welcome & goodbye
├── custom-template.json         # Template kustom
├── .env                         # Konfigurasi token & server aktif
├── .env.example                 # Contoh format environment variables
└── README.md                    # Dokumentasi lengkap berbahasa Indonesia
```

---

## 📄 Lisensi
Proyek ini dirilis di bawah lisensi **ISC**.
