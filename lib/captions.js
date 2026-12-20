// Utilitas untuk mengubah segmen Whisper menjadi cue subtitle (SRT dan VTT)

const MAX_CUE_CHARS = 76; // maksimal karakter per cue (2 baris), sisakan ruang untuk batas kata
const LINE_CHARS = 42; // maksimal karakter per baris

export function chunkText(text, max = MAX_CUE_CHARS) {
  const words = text.split(' ');
  const out = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > max) {
      out.push(cur);
      cur = w;
    } else {
      cur = cur ? cur + ' ' + w : w;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function wrapLines(text, max = LINE_CHARS) {
  if (text.length <= max) return text;
  const words = text.split(' ');
  if (words.length < 2) return text;
  // Pilih titik pisah yang membuat baris terpanjang sependek mungkin
  let best = 1;
  let bestLongest = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ').length;
    const b = text.length - a - 1;
    const longest = Math.max(a, b);
    if (longest < bestLongest) {
      bestLongest = longest;
      best = i;
    }
  }
  return words.slice(0, best).join(' ') + '\n' + words.slice(best).join(' ');
}

// Memecah segmen panjang menjadi cue pendek dengan pembagian waktu proporsional
export function toCues(segments) {
  const cues = [];
  for (const seg of segments || []) {
    const text = String(seg.text || '').trim().replace(/\s+/g, ' ');
    if (!text) continue;
    const start = Number(seg.start) || 0;
    const end = Number(seg.end) || start + 1;
    const chunks = chunkText(text);
    const total = chunks.reduce((a, c) => a + c.length, 0);
    const dur = Math.max(end - start, 0.2);
    let t = start;
    for (const c of chunks) {
      const d = dur * (c.length / total);
      cues.push({ start: t, end: t + d, text: wrapLines(c) });
      t += d;
    }
  }
  return cues;
}

export function formatTime(sec, sep) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(r, 3)}`;
}

export function toSRT(cues) {
  return (
    cues
      .map((c, i) => `${i + 1}\n${formatTime(c.start, ',')} --> ${formatTime(c.end, ',')}\n${c.text}`)
      .join('\n\n') + '\n'
  );
}

export function toVTT(cues) {
  return (
    'WEBVTT\n\n' +
    cues
      .map((c) => `${formatTime(c.start, '.')} --> ${formatTime(c.end, '.')}\n${c.text}`)
      .join('\n\n') +
    '\n'
  );
}
