// Pengujian otomatis tanpa API key asli: upstream (Groq dan Gemini) ditiru dengan server lokal
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { toCues, toSRT, toVTT, formatTime } from '../lib/captions.js';

// 1. Uji fungsi caption
assert.equal(formatTime(3661.5, ','), '01:01:01,500');
const cues = toCues([{ start: 0, end: 10, text: 'Halo semua selamat datang di kuliah pemrograman web hari ini kita akan membahas dasar HTTP dan REST API' }]);
assert.ok(cues.length >= 2, 'segmen panjang harus dipecah');
assert.ok(cues.every((c) => c.text.split('\n').every((l) => l.length <= 42)), 'tiap baris maksimal 42 karakter');
assert.ok(cues[0].end <= cues[1].start + 1e-9, 'cue tidak boleh tumpang tindih');
assert.match(toSRT(cues), /^1\n00:00:00,000 --> /);
assert.match(toVTT(cues), /^WEBVTT\n\n00:00:00\.000 --> /);
console.log('OK  lib/captions');

// 2. Server tiruan untuk Groq dan Gemini
const mock = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url.endsWith('/chat/completions')) {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      return send(200, { choices: [{ message: { content: 'Jawaban tiruan. model=' + body.model + ' effort=' + body.reasoning_effort + ' sistem=' + body.messages[0].content.length } }] });
    }
    if (req.url.endsWith('/audio/transcriptions')) {
      return send(200, { text: 'Halo dunia', language: 'indonesian', duration: 4, segments: [{ start: 0, end: 2, text: ' Halo' }, { start: 2, end: 4, text: ' dunia' }] });
    }
    if (req.url.includes(':generateContent')) {
      if (req.headers['x-goog-api-key'] !== 'gemini-test') return send(403, { error: { message: 'bad key' } });
      return send(200, { candidates: [{ content: { parts: [{ text: 'Teks dari gambar' }] } }] });
    }
    send(404, { error: { message: 'not found' } });
  });
});
await new Promise((r) => mock.listen(0, r));
const mockPort = mock.address().port;

const APP_PORT = 3999;
const app = spawn('node', ['server.js'], {
  env: {
    ...process.env,
    PORT: String(APP_PORT),
    GROQ_API_KEY: 'groq-test',
    GEMINI_API_KEY: 'gemini-test',
    GROQ_BASE_URL: `http://localhost:${mockPort}/openai/v1`,
    GEMINI_BASE_URL: `http://localhost:${mockPort}/v1beta`,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve) => app.stdout.on('data', (d) => String(d).includes('berjalan') && resolve()));
const base = `http://localhost:${APP_PORT}`;

try {
  const health = await (await fetch(base + '/api/health')).json();
  assert.equal(health.groq, true);
  assert.equal(health.gemini, true);
  console.log('OK  /api/health');

  let r = await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Apa itu REST?' }], materi: 'REST adalah gaya arsitektur.' }) });
  assert.equal(r.status, 200);
  assert.match((await r.json()).reply, /Jawaban tiruan\. model=openai\/gpt-oss-120b effort=low/);
  r = await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [] }) });
  assert.equal(r.status, 400);
  console.log('OK  /api/chat');

  let fd = new FormData();
  fd.append('file', new Blob([Buffer.from('fake audio')], { type: 'audio/mpeg' }), 'kuliah.mp3');
  fd.append('language', 'id');
  r = await fetch(base + '/api/caption', { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  const cap = await r.json();
  assert.match(cap.srt, /00:00:00,000 --> 00:00:02,000\nHalo/);
  assert.match(cap.vtt, /^WEBVTT/);
  fd = new FormData();
  fd.append('file', new Blob(['x']), 'a.mp3');
  fd.append('language', 'bukan-kode');
  r = await fetch(base + '/api/caption', { method: 'POST', body: fd });
  assert.equal(r.status, 400);
  console.log('OK  /api/caption');

  fd = new FormData();
  fd.append('file', new Blob([Buffer.from('fake png')], { type: 'image/png' }), 'papan.png');
  r = await fetch(base + '/api/ocr', { method: 'POST', body: fd });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).text, 'Teks dari gambar');
  fd = new FormData();
  fd.append('file', new Blob(['x'], { type: 'application/pdf' }), 'a.pdf');
  r = await fetch(base + '/api/ocr', { method: 'POST', body: fd });
  assert.equal(r.status, 415);
  console.log('OK  /api/ocr');

  const html = await (await fetch(base + '/')).text();
  assert.match(html, /Asisten Belajar AI/);
  console.log('OK  halaman utama');
  console.log('\nSemua pengujian lulus.');
} finally {
  app.kill();
  mock.close();
}
