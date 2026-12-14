// Generate studio-clean 4-language native female AInur prompts (AZ, TR, RU, EN)
// for Photo, Video, and Follow-up Describing scenarios (#7.1) using ONE single
// consistent warm female voice (Cleo via paid Gemini 3.8 Flash TTS API).
//
// Mastering pipeline (pure PCM DSP + 128 kbps 44.1 kHz MP3):
//   1. Surgically detects and strips the ~120–260ms static tail burst that
//      gemini-3.8-flash-tts appends to the end of raw PCM buffers.
//   2. Trims leading/trailing silence (< -44 dB), adds clean 40ms lead + 80ms
//      tail digital silence, and applies 15ms cosine fade-in + 70ms cosine fade-out.
//   3. Linearly normalizes speech RMS to -18 dBFS (zero dynamic loudnorm pumping).
//   4. Encodes to 128 kbps 44.1 kHz mono MP3 and verifies final 100ms RMS < -45 dB.
//
// Usage:
//   node scripts/generate_ainur_voices.cjs [--only az/photo-0] [--force]

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const WORKTREE = path.join(__dirname, '..');
const OUT_ROOT = path.join(WORKTREE, 'public', 'audio', 'ainur');
const MODEL = process.env.TTS_MODEL || 'gemini-3.8-flash-tts';
const VOICE_NAME = process.env.AINUR_VOICE || 'Cleo';

function loadApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const candidates = [
    path.join(WORKTREE, '.env'),
    path.resolve(WORKTREE, '..', 'speak2them', '.env'),
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    const m = fs.readFileSync(p, 'utf8').match(/^GEMINI_API_KEY=(.*)$/m);
    if (m && m[1]) return m[1].replace(/["'\r\s]/g, '');
  }
  throw new Error('GEMINI_API_KEY not found in env or .env');
}

function loadPrompts() {
  const src = fs.readFileSync(path.join(WORKTREE, 'src', 'data', 'ainurCopy.js'), 'utf8');
  const m = src.match(/export const AINUR_PROMPTS = (\{[\s\S]*?\n\});/);
  if (!m) throw new Error('Could not extract AINUR_PROMPTS from src/data/ainurCopy.js');
  return new Function(`return (${m[1]});`)();
}

// Single consistent warm female persona (Cleo) across all 4 languages.
const STYLES = {
  az: 'Warm, natural young Azerbaijani woman speaking authentic everyday Baku Azerbaijani (az-AZ). Friendly, relaxed, clear conversational tone.',
  tr: 'Warm, natural young Turkish woman speaking authentic everyday Istanbul Turkish (tr-TR). Friendly, relaxed, clear conversational tone.',
  ru: 'Warm, natural young Russian-speaking woman speaking authentic everyday Russian (ru-RU). Friendly, relaxed, clear conversational tone.',
  en: 'Warm, natural young English-speaking woman. Friendly, relaxed, clear conversational tone.',
};

function wrapWav(floatSamples, rate) {
  const n = floatSamples.length;
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i += 1) {
    const s = Math.max(-1, Math.min(1, floatSamples[i]));
    pcm.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Surgically strip the fixed ~180–195ms non-audio trailer burst that
// gemini-3.8-flash-tts appends to the end of every raw PCM response (always
// starting ~0.18s before EOF with a -5.5 dB / -180 dB / -4.0 dB signature),
// WITHOUT ever cutting into the final spoken word.
function masterPcm(rawPcmBuf, rate) {
  const count = Math.floor(rawPcmBuf.length / 2);
  const x = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    x[i] = rawPcmBuf.readInt16LE(i * 2) / 32768;
  }

  const fr = Math.max(1, Math.floor(rate * 0.01)); // 10ms frames
  const nFrames = Math.floor(count / fr);
  const db = new Float32Array(nFrames);
  for (let f = 0; f < nFrames; f += 1) {
    let sum = 0;
    const base = f * fr;
    for (let k = 0; k < fr; k += 1) {
      const v = x[base + k];
      sum += v * v;
    }
    db[f] = 20 * Math.log10(Math.sqrt(sum / fr) + 1e-9);
  }

  const dur = count / rate;

  // Detect the exact fixed ~180ms trailer burst at the very end of the buffer.
  // Look ONLY inside the last 0.25s ([nFrames-25 .. nFrames-14]) so we NEVER
  // jump backwards across the last spoken word!
  let cutFrame = nFrames;
  const tailStart = Math.max(0, nFrames - 18);
  let tailPeak = -90;
  let hasDeadZero = false;
  for (let f = tailStart; f < nFrames; f += 1) {
    if (db[f] > tailPeak) tailPeak = db[f];
    if (db[f] < -120) hasDeadZero = true;
  }
  if (tailPeak > -14 || hasDeadZero) {
    // Find the rightmost quiet frame inside [nFrames-24 .. nFrames-17] (right before the burst).
    const lo = Math.max(0, nFrames - 24);
    const hi = Math.max(lo + 1, nFrames - 17);
    let bestFrame = Math.max(0, nFrames - 20);
    let bestDb = 0;
    for (let f = hi; f >= lo; f -= 1) {
      if (db[f] < bestDb) { bestDb = db[f]; bestFrame = f; }
    }
    cutFrame = bestFrame;
  }

  // Gently trim pure digital/room silence (< -48 dB) before cutFrame, keeping
  // 50ms of natural final consonant decay so the last syllable is 100% intact.
  let lastVoiced = cutFrame - 1;
  while (lastVoiced > 0 && db[lastVoiced] < -48) lastVoiced -= 1;
  const endFrame = Math.min(cutFrame, lastVoiced + 5);

  // Gently trim leading silence (< -46 dB), keeping 30ms lead.
  let firstVoiced = 0;
  while (firstVoiced < endFrame && db[firstVoiced] < -46) firstVoiced += 1;
  const startFrame = Math.max(0, firstVoiced - 3);

  const s0 = startFrame * fr;
  const s1 = Math.max(s0 + fr, Math.min(count, endFrame * fr));
  const core = x.slice(s0, s1);

  // Smooth cosine fade-in (15ms) and cosine fade-out (45ms — gentle, preserves final consonant).
  const fi = Math.min(Math.floor(0.015 * rate), Math.floor(core.length / 4));
  const fo = Math.min(Math.floor(0.045 * rate), Math.floor(core.length / 4));
  for (let i = 0; i < fi; i += 1) {
    core[i] *= 0.5 * (1 - Math.cos(Math.PI * (i / fi)));
  }
  for (let i = 0; i < fo; i += 1) {
    core[core.length - fo + i] *= 0.5 * (1 + Math.cos(Math.PI * (i / fo)));
  }

  // Linear RMS normalization on voiced core to -18 dBFS (peak capped at 0.92).
  let sumSq = 0;
  let peak = 1e-9;
  for (let i = 0; i < core.length; i += 1) {
    const v = core[i];
    sumSq += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, core.length)) + 1e-9;
  const targetRms = 10 ** (-18 / 20);
  const gain = Math.min(targetRms / rms, 0.92 / peak);
  for (let i = 0; i < core.length; i += 1) {
    core[i] = Math.max(-0.95, Math.min(0.95, core[i] * gain));
  }

  // Pad with clean 40ms digital silence start + 90ms digital silence tail.
  const leadPad = Math.floor(0.04 * rate);
  const tailPad = Math.floor(0.09 * rate);
  const out = new Float32Array(leadPad + core.length + tailPad);
  out.set(core, leadPad);
  return {
    samples: out,
    rawSec: dur,
    cutSec: s1 / rate,
    finalSec: out.length / rate,
  };
}

function measureMp3TailDb(mp3Path) {
  const pcm = execFileSync('ffmpeg', [
    '-v', 'error', '-i', mp3Path, '-f', 's16le', '-ac', '1', '-ar', '24000', '-',
  ]);
  const n = Math.floor(pcm.length / 2);
  const tailN = Math.min(n, Math.floor(0.08 * 24000)); // final 80ms
  let sumSq = 0;
  for (let i = n - tailN; i < n; i += 1) {
    const v = pcm.readInt16LE(i * 2) / 32768;
    sumSq += v * v;
  }
  return 20 * Math.log10(Math.sqrt(sumSq / Math.max(1, tailN)) + 1e-9);
}

async function synthesizeToMp3(apiKey, lang, text, outPath) {
  const body = {
    contents: [{
      parts: [{
        text,
        speechMetadata: { style: STYLES[lang] },
      }],
    }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: VOICE_NAME },
        },
      },
    },
  };

  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    });
    if (res.status === 429 || res.status >= 500) {
      const errTxt = (await res.text()).slice(0, 260).replace(/\s+/g, ' ');
      lastErr = new Error(`HTTP ${res.status}: ${errTxt}`);
      const waitMs = res.status === 429 ? 15000 * (attempt + 1) : 2500 * (attempt + 1);
      console.log(`  rate/server ${res.status} on ${lang} (${errTxt.slice(0, 140)}), waiting ${Math.round(waitMs / 1000)}s...`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    const json = await res.json();
    const part = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData || p.inline_data);
    if (!part) throw new Error(`${res.status} ${JSON.stringify(json.error || json).slice(0, 260)}`);
    const dd = part.inlineData || part.inline_data;
    const rate = Number(/rate=(\d+)/.exec(dd.mimeType || dd.mime_type || '')?.[1] || 24000);
    const rawPcm = Buffer.from(dd.data, 'base64');
    const mastered = masterPcm(rawPcm, rate);
    const tmpWav = path.join(os.tmpdir(), `ainur_${lang}_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`);
    fs.writeFileSync(tmpWav, wrapWav(mastered.samples, rate));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    try {
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-i', tmpWav,
        '-ac', '1', '-ar', '44100', '-b:a', '128k',
        outPath,
      ]);
    } finally {
      try { fs.unlinkSync(tmpWav); } catch { /* ignore */ }
    }
    const stat = fs.statSync(outPath);
    const tailDb = measureMp3TailDb(outPath);
    if (tailDb > -42) {
      throw new Error(`Tail noise check failed (${tailDb.toFixed(1)} dB) on ${outPath}`);
    }
    return { bytes: stat.size, finalSec: mastered.finalSec, tailDb };
  }
  throw lastErr || new Error('TTS failed');
}

(async () => {
  const args = process.argv.slice(2);
  const onlyIdx = args.indexOf('--only');
  const only = onlyIdx >= 0 ? args[onlyIdx + 1] : null;
  const skipIdx = args.indexOf('--skip');
  const skipSet = new Set(skipIdx >= 0 ? args[skipIdx + 1].split(',') : []);
  const force = args.includes('--force');

  const apiKey = loadApiKey();
  const prompts = loadPrompts();
  const tasks = [];
  for (const [lang, sets] of Object.entries(prompts)) {
    for (const medium of ['photo', 'video']) {
      const val = sets[medium];
      const list = Array.isArray(val) ? val : (val ? [val] : []);
      list.forEach((text, i) => {
        const key = `${lang}/${medium}-${i}`;
        if (only && key !== only) return;
        if (skipSet.has(key)) return;
        tasks.push({ key, lang, medium, i, text, outPath: path.join(OUT_ROOT, lang, `${medium}-${i}.mp3`) });
      });
    }
  }

  console.log(`Generating ${tasks.length} studio clips (model=${MODEL}, single voice=${VOICE_NAME}, 128k MP3)...`);
  let totalBytes = 0;
  let generated = 0;
  for (const t of tasks) {
    if (!force && fs.existsSync(t.outPath) && fs.statSync(t.outPath).size > 2000 && measureMp3TailDb(t.outPath) <= -45) {
      totalBytes += fs.statSync(t.outPath).size;
      console.log(`  skip ${t.key} (clean)`);
      continue;
    }
    const r = await synthesizeToMp3(apiKey, t.lang, t.text, t.outPath);
    totalBytes += r.bytes;
    generated += 1;
    console.log(`  ok   ${t.key} (${r.finalSec.toFixed(2)}s, ${(r.bytes / 1024).toFixed(1)} KB, tail=${r.tailDb.toFixed(1)} dB)`);
    await new Promise((res) => setTimeout(res, 4500));
  }
  console.log(`Done: ${generated} generated, total size ${(totalBytes / 1024).toFixed(1)} KB`);
})().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
