// Generate static 4-language native female AInur prompts (AZ, TR, RU, EN) for
// Photo & Video Describing (#7.1) via paid Gemini 3.8 Flash TTS API.
// Writes compact 48kbps mono MP3s (-16 LUFS, trimmed silence) into:
//   public/audio/ainur/{az,tr,ru,en}/{photo,video}-{0..4}.mp3
// Commercially licensed under paid Gemini API billing; $0 ongoing runtime cost.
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

// Parse AINUR_PROMPTS straight from src/data/ainurCopy.js (single source of truth).
function loadPrompts() {
  const src = fs.readFileSync(path.join(WORKTREE, 'src', 'data', 'ainurCopy.js'), 'utf8');
  const m = src.match(/export const AINUR_PROMPTS = (\{[\s\S]*?\n\});/);
  if (!m) throw new Error('Could not extract AINUR_PROMPTS from src/data/ainurCopy.js');
  return new Function(`return (${m[1]});`)();
}

const STYLES = {
  az: 'Warm, natural young Azerbaijani woman speaking authentic everyday Baku Azerbaijani (az-AZ). Crisp Azerbaijani vowels and consonants, NOT Turkish or Russian accent. Friendly, encouraging, natural conversational cadence.',
  tr: 'Warm, natural young Turkish woman speaking authentic everyday Istanbul Turkish (tr-TR). Friendly, encouraging, relaxed conversational cadence — never robotic.',
  ru: 'Warm, natural young Russian-speaking woman speaking authentic everyday Russian (ru-RU). Friendly, clear, encouraging conversational cadence — never robotic.',
  en: 'Warm, natural young English-speaking woman. Friendly, encouraging, relaxed conversational cadence — like a kind speaking partner, never robotic.',
};

function wrapWav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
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
      lastErr = new Error(`HTTP ${res.status}`);
      const waitMs = res.status === 429 ? 15000 * (attempt + 1) : 2500 * (attempt + 1);
      console.log(`  rate/server ${res.status} on ${lang}, waiting ${Math.round(waitMs / 1000)}s...`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    const json = await res.json();
    const part = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData || p.inline_data);
    if (!part) throw new Error(`${res.status} ${JSON.stringify(json.error || json).slice(0, 260)}`);
    const dd = part.inlineData || part.inline_data;
    const rate = Number(/rate=(\d+)/.exec(dd.mimeType || dd.mime_type || '')?.[1] || 24000);
    const pcm = Buffer.from(dd.data, 'base64');
    const tmpWav = path.join(os.tmpdir(), `ainur_${lang}_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`);
    fs.writeFileSync(tmpWav, wrapWav(pcm, rate));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    try {
      execFileSync('ffmpeg', [
        '-y', '-loglevel', 'error',
        '-i', tmpWav,
        '-af', 'silenceremove=start_periods=1:start_duration=0.05:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_duration=0.05:start_threshold=-45dB,areverse,loudnorm=I=-16:TP=-1.5:LRA=11',
        '-ac', '1', '-ar', '24000', '-b:a', '48k',
        outPath,
      ]);
    } finally {
      try { fs.unlinkSync(tmpWav); } catch { /* ignore */ }
    }
    const stat = fs.statSync(outPath);
    return { bytes: stat.size, rawSec: pcm.length / 2 / rate };
  }
  throw lastErr || new Error('TTS failed');
}

(async () => {
  const args = process.argv.slice(2);
  const onlyIdx = args.indexOf('--only');
  const only = onlyIdx >= 0 ? args[onlyIdx + 1] : null;
  const force = args.includes('--force');

  const apiKey = loadApiKey();
  const prompts = loadPrompts();
  const tasks = [];
  for (const [lang, sets] of Object.entries(prompts)) {
    for (const medium of ['photo', 'video']) {
      sets[medium].forEach((text, i) => {
        const key = `${lang}/${medium}-${i}`;
        if (only && key !== only) return;
        tasks.push({ key, lang, medium, i, text, outPath: path.join(OUT_ROOT, lang, `${medium}-${i}.mp3`) });
      });
    }
  }

  console.log(`Generating ${tasks.length} clips (model=${MODEL}, voice=${VOICE_NAME})...`);
  let totalBytes = 0;
  let generated = 0;
  for (const t of tasks) {
    if (!force && fs.existsSync(t.outPath) && fs.statSync(t.outPath).size > 2000) {
      totalBytes += fs.statSync(t.outPath).size;
      console.log(`  skip ${t.key} (exists)`);
      continue;
    }
    const r = await synthesizeToMp3(apiKey, t.lang, t.text, t.outPath);
    totalBytes += r.bytes;
    generated += 1;
    console.log(`  ok   ${t.key} (${r.rawSec.toFixed(1)}s, ${(r.bytes / 1024).toFixed(1)} KB)`);
    await new Promise((res) => setTimeout(res, 4500));
  }
  console.log(`Done: ${generated} generated, total size ${(totalBytes / 1024).toFixed(1)} KB`);
})().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
