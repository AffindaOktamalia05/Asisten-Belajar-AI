import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCues, toSRT, toVTT } from './lib/captions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 3000;
const GROQ_KEY = process.env.GROQ_API_KEY || '';
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';

// Model bisa diganti lewat .env karena nama model sering berubah
const CHAT_MODEL = process.env.GROQ_CHAT_MODEL || 'openai/gpt-oss-120b';
const STT_MODEL = process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo';
const VISION_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

// Base URL bisa dioverride untuk keperluan pengujian dengan server tiruan
const GROQ_BASE = process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1';
const GEMINI_BASE = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';

const MAX_AUDIO_MB = 25; // batas free tier Groq untuk file audio
const MAX_IMAGE_MB = 10;
const MAX_MATERI_CHARS = 6000; // dijaga agar tidak melewati batas 8K token per menit di free tier Groq
const MAX_HISTORY_MSGS = 6;
const MAX_MSG_CHARS = 1500;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireKey(value, name) {
  if (!value) throw new HttpError(503, `${name} belum diisi di file .env`);
}

// Membaca respons dari API pihak ketiga dan menerjemahkan error ke pesan yang ramah
async function readUpstream(r, provider) {
  const raw = await r.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    /* respons bukan JSON */
  }
  if (!r.ok) {
    const detail = data?.error?.message || raw.slice(0, 200);
    if (r.status === 429) throw new HttpError(429, `Kuota gratis ${provider} sedang habis. Tunggu beberapa saat lalu coba lagi.`);
    if (r.status === 401 || r.status === 403) throw new HttpError(502, `API key ${provider} ditolak. Periksa kembali isi file .env.`);
    if (r.status === 413) throw new HttpError(413, `Permintaan terlalu besar untuk ${provider}. Kurangi materi yang dicentang atau reset percakapan.`);
    if (r.status === 404 || /does not exist|not found|decommission|deprecat/i.test(detail)) {
      throw new HttpError(502, `Model ${provider} tidak tersedia (kemungkinan sudah dipensiunkan). Ganti nama model lewat GROQ_CHAT_MODEL atau GEMINI_MODEL di .env. Detail: ${detail}`);
    }
    throw new HttpError(502, `${provider} mengembalikan error: ${detail}`);
  }
  if (!data) throw new HttpError(502, `Respons ${provider} tidak dapat dibaca.`);
  return data;
}

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const uploadAudio = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_AUDIO_MB * 1024 * 1024 } });
const uploadImage = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_MB * 1024 * 1024 } });

// Wrapper agar error async ditangani seragam
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    const status = err instanceof HttpError ? err.status : err.code === 'LIMIT_FILE_SIZE' ? 413 : 500;
    const message =
      err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran file melebihi batas yang diizinkan.' : err instanceof HttpError ? err.message : 'Terjadi kesalahan di server.';
    if (status === 500) console.error(err);
    res.status(status).json({ error: message });
  }
};

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    groq: Boolean(GROQ_KEY),
    gemini: Boolean(GEMINI_KEY),
    models: { chat: CHAT_MODEL, stt: STT_MODEL, vision: VISION_MODEL },
    limits: { audioMB: MAX_AUDIO_MB, imageMB: MAX_IMAGE_MB },
  });
});

// Skill 1: Chatbot LLM (Groq)
app.post(
  '/api/chat',
  handle(async (req, res) => {
    requireKey(GROQ_KEY, 'GROQ_API_KEY');
    const { messages, materi } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) throw new HttpError(400, 'Pesan kosong.');

    const history = messages
      .slice(-MAX_HISTORY_MSGS)
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_MSG_CHARS) }));
    if (history.length === 0) throw new HttpError(400, 'Pesan tidak valid.');

    let system =
      'Kamu adalah asisten belajar untuk mahasiswa Indonesia. Jawab dengan bahasa Indonesia yang jelas dan ringkas, ' +
      'gunakan contoh bila perlu, dan jangan mengarang fakta. Jika tidak yakin, katakan terus terang.';
    if (typeof materi === 'string' && materi.trim()) {
      system +=
        '\n\nBerikut materi milik pengguna (hasil transkrip kuliah atau catatan dari gambar). ' +
        'Utamakan materi ini saat menjawab, dan sebutkan jika jawabannya tidak ada di materi.\n\n' +
        materi.slice(0, MAX_MATERI_CHARS);
    }

    const r = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${GROQ_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: CHAT_MODEL,
        messages: [{ role: 'system', content: system }, ...history],
        temperature: 0.4,
        max_tokens: 1500,
        // Model gpt-oss adalah model reasoning. Effort rendah menjaga jawaban cepat dan hemat kuota
        ...(CHAT_MODEL.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
      }),
    });
    const data = await readUpstream(r, 'Groq');
    const reply = data?.choices?.[0]?.message?.content;
    if (!reply) throw new HttpError(502, 'Groq tidak mengembalikan jawaban.');
    res.json({ reply });
  }),
);

// Skill 2: Auto Caption (Groq Whisper menghasilkan timestamp, server membentuk SRT dan VTT)
app.post(
  '/api/caption',
  uploadAudio.single('file'),
  handle(async (req, res) => {
    requireKey(GROQ_KEY, 'GROQ_API_KEY');
    if (!req.file) throw new HttpError(400, 'Belum ada file audio atau video yang diunggah.');

    const language = String(req.body?.language || '').trim().toLowerCase();
    if (language && !/^[a-z]{2,3}$/.test(language)) throw new HttpError(400, 'Kode bahasa tidak valid.');

    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname || 'media');
    form.append('model', STT_MODEL);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    form.append('temperature', '0');
    if (language) form.append('language', language);

    const r = await fetch(`${GROQ_BASE}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${GROQ_KEY}` },
      body: form,
    });
    const data = await readUpstream(r, 'Groq');

    const cues = toCues(data.segments || []);
    if (cues.length === 0) throw new HttpError(422, 'Tidak ada ucapan yang terdeteksi pada file ini.');

    res.json({
      language: data.language || language || null,
      duration: data.duration ?? null,
      text: String(data.text || '').trim(),
      cues: cues.map((c) => ({ start: c.start, end: c.end, text: c.text })),
      srt: toSRT(cues),
      vtt: toVTT(cues),
    });
  }),
);

// Skill 3: Image to Text (Gemini vision)
const ALLOWED_IMAGES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif']);

app.post(
  '/api/ocr',
  uploadImage.single('file'),
  handle(async (req, res) => {
    requireKey(GEMINI_KEY, 'GEMINI_API_KEY');
    if (!req.file) throw new HttpError(400, 'Belum ada gambar yang diunggah.');
    if (!ALLOWED_IMAGES.has(req.file.mimetype)) throw new HttpError(415, 'Format gambar harus PNG, JPEG, WEBP, atau HEIC.');

    const mode = req.body?.mode === 'rapi' ? 'rapi' : 'persis';
    const prompt =
      mode === 'rapi'
        ? 'Baca semua teks pada gambar ini (boleh tulisan tangan, papan tulis, atau slide). Susun hasilnya menjadi catatan rapi dalam format Markdown dengan judul dan poin. Jangan menambah informasi yang tidak ada di gambar. Tulis [tidak terbaca] untuk bagian yang tidak jelas.'
        : 'Salin semua teks pada gambar ini apa adanya, urut dari atas ke bawah. Pertahankan bahasa asli dan jangan menambah komentar. Tulis [tidak terbaca] untuk bagian yang tidak jelas.';

    const r = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(VISION_MODEL)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': GEMINI_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }, { inline_data: { mime_type: req.file.mimetype, data: req.file.buffer.toString('base64') } }],
          },
        ],
        generationConfig: { temperature: 0 },
      }),
    });
    const data = await readUpstream(r, 'Gemini');
    const text = (data?.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('')
      .trim();
    if (!text) throw new HttpError(422, 'Tidak ada teks yang terbaca pada gambar ini.');
    res.json({ text, mode });
  }),
);

app.listen(PORT, () => {
  console.log(`Asisten Belajar AI berjalan di http://localhost:${PORT}`);
  if (!GROQ_KEY) console.warn('Peringatan: GROQ_API_KEY belum diisi (Chat dan Auto Caption belum bisa dipakai).');
  if (!GEMINI_KEY) console.warn('Peringatan: GEMINI_API_KEY belum diisi (Image to Text belum bisa dipakai).');
});
