# Asisten Belajar AI

Aplikasi web berbasis AI untuk membantu mahasiswa belajar. Tiga skill AI dalam satu aplikasi:

| No | Skill | API | Model |
|----|-------|-----|-------|
| 1 | Chatbot LLM (wajib) | Groq | openai/gpt-oss-120b |
| 2 | Auto Caption (audio atau video ke subtitle SRT dan VTT) | Groq | whisper-large-v3-turbo |
| 3 | Image to Text (OCR papan tulis, slide, tulisan tangan) | Google Gemini | gemini-3.5-flash-lite |

Alur utama: unggah rekaman kuliah atau foto papan tulis, simpan hasilnya ke panel **Materi**, lalu tanyakan isinya ke chatbot.

## Masalah yang diselesaikan

Mahasiswa sering punya rekaman kuliah dan foto papan tulis yang sulit dicari ulang. Aplikasi ini mengubahnya menjadi teks yang bisa dicari dan ditanyakan, plus subtitle untuk video kuliah.

## Struktur proyek

```
asisten-belajar-ai/
  server.js            backend Express, 3 endpoint AI
  lib/captions.js      pembuat SRT dan VTT
  public/index.html    antarmuka web
  test/run.js          pengujian otomatis (tanpa API key asli)
  Dockerfile           multi-stage, user non-root, healthcheck
  docker-compose.yml
  .env.example
```

## Langkah 1: Ambil API key gratis

1. Groq: buka https://console.groq.com/keys lalu buat key.
2. Gemini: buka https://aistudio.google.com/apikey lalu buat key.

## Langkah 2: Siapkan file .env

```bash
cp .env.example .env
```

Isi `GROQ_API_KEY` dan `GEMINI_API_KEY` di file `.env`. File ini jangan pernah di-commit atau dikumpulkan.

## Langkah 3A: Jalankan dengan Docker Compose (disarankan)

```bash
docker compose up --build
```

Buka http://localhost:3000. Hentikan dengan `Ctrl+C`, atau jalankan di latar belakang dengan `docker compose up -d --build` dan matikan dengan `docker compose down`.

## Langkah 3B: Jalankan dengan Docker biasa

```bash
docker build -t asisten-belajar-ai:1.0 .
docker run -d --name asisten-belajar-ai -p 3000:3000 --env-file .env asisten-belajar-ai:1.0
```

Cek status container dan log:

```bash
docker ps
docker logs asisten-belajar-ai
```

## Langkah 3C: Tanpa Docker

```bash
npm install
npm start
```

## Pengujian

```bash
npm test
```

Pengujian memakai server tiruan untuk Groq dan Gemini, jadi tidak memakai kuota API.

## Catatan batas free tier

- Groq free tier (per halaman rate limit resmi, dicek 20 Desember 2026): chat sekitar 10 permintaan per menit, 100 per hari, 8K token per menit. Whisper sekitar 100 permintaan per hari dan 7.2K detik audio per hari (2 jam). Aplikasi membatasi materi dan riwayat chat agar tidak melewati batas token.
- Model Llama lama (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`) sudah ditutup Groq sejak 16 Agustus 2026.
- Groq: file audio maksimal 25 MB per permintaan di free tier. Kompres dengan ffmpeg bila perlu:
  `ffmpeg -i input.mp4 -ar 16000 -ac 1 -b:a 64k output.mp3`
- Kuota gratis Groq dan Gemini bisa berubah. Cek halaman limit masing-masing sebelum demo.
- Nama model bisa diganti lewat `.env` tanpa mengubah kode.

## Troubleshooting

| Gejala | Penyebab | Solusi |
|--------|----------|--------|
| Muncul "belum diisi di .env" | Key kosong | Isi `.env` lalu restart container |
| Error 429 | Kuota gratis habis | Tunggu beberapa menit |
| Port 3000 sudah dipakai | Aplikasi lain berjalan | Ganti `"3000:3000"` menjadi `"3001:3000"` di compose |
