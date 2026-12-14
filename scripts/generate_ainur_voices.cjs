// Generate studio-clean 4-language AInur prompts (AZ, TR, RU, EN) using
// Gemini 3.8 Flash TTS via the /v1beta/interactions endpoint with explicit
// speech_metadata style annotations and FFmpeg 2-pass loudnorm (-14.0 LUFS, TP <= -1.5 dBTP).
//
// Strict audio rules:
//   - Endpoint: POST https://generativelanguage.googleapis.com/v1beta/interactions
//   - Style instructions ONLY in annotations[{ type: "speech_metadata", style }] (NEVER in text).
//   - NEVER apply atempo or rubberband (preserves natural pitch/intonation).
//   - Trim ONLY natural silence (and strip any raw non-audio trailer spike if present).
//   - Finalize with FFmpeg 2-pass loudnorm (I=-14.0, TP=-1.5, LRA=11, linear=true) → 128k 44.1kHz MP3.
//
// Usage:
//   node scripts/generate_ainur_voices.cjs [--only az/photo-0] [--force] [--voice voice_3ptdng9go1u7] [--model gemini-3.8-flash-tts]
//   node scripts/generate_ainur_voices.cjs --test --lang az --text "Şəkildə nə görürsən? Şəkli necə təsvir edərdin?" --out path/to/test.mp3

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const WORKTREE = path.join(__dirname, '..');
const OUT_ROOT = path.join(WORKTREE, 'public', 'audio', 'ainur');
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = process.env.TTS_MODEL || 'gemini-3.8-flash-tts';
const DEFAULT_VOICE = process.env.AINUR_VOICE || 'voice_h6vaupk1u0vi';

// Language-specific mandatory style templates (never mixed across languages).
const STYLES = {
  az: (
    'Native Baku Azerbaijani (az-AZ) pronunciation and natural everyday lively intonation, ' +
    'NOT Turkish, NOT Russian. Crisp Azerbaijani vowels and consonants (ə, ı, ö, ü, ğ, ş, ç). ' +
    'Bright, awake, brisk everyday conversational speed — natural lively pace, NEVER slow, NEVER sleepy, NEVER drawn out. ' +
    'Use genuine, warm, curious conversational question intonation — NOT flat, NOT declarative, NOT robotic. ' +
    "In Azerbaijani wh-questions, clearly lift pitch and stress on the question word ('nə', 'necə', 'harada', 'kim') " +
    'with an inviting upward-curious cadence, as if asking a friend face-to-face while looking at an image together. ' +
    'Leaning in with friendly curiosity, asking the listener directly.'
  ),
  tr: (
    'Native Istanbul Turkish (tr-TR) warm, awake, brisk natural conversational question intonation, ' +
    'friendly and engaging, never slow, never sleepy, never announcer-like. ' +
    'Leaning in with friendly curiosity, asking the listener directly.'
  ),
  ru: (
    'Native Russian (ru-RU) warm, awake, brisk conversational intonation, never slow or sleepy. ' +
    'Clearly mark question intonation with natural Russian IK-2/IK-3 pitch rise on the question word or stressed syllable, ' +
    'lively and friendly, never flat. ' +
    'Leaning in with friendly curiosity, asking the listener directly.'
  ),
  en: (
    'Native natural English (en-US) warm, awake, brisk curious conversational question intonation, ' +
    'friendly and engaging, never slow, never sleepy, never flat or robotic. ' +
    'Leaning in with friendly curiosity, asking the listener directly.'
  ),
};

const TAKE2_BOOST = {
  az: " EXTRA EMPHASIS: Make the questioning melody unmistakably bright, expressive, and genuinely curious — noticeably raise pitch on 'nə' and 'necə' with natural conversational bounce, zero flatness.",
  tr: ' EXTRA EMPHASIS: Make the questioning melody unmistakably warm, expressive, and genuinely curious with natural conversational bounce, zero flatness.',
  ru: ' EXTRA EMPHASIS: Make the IK-2/IK-3 Russian question pitch contour unmistakably lively and curious, zero flatness.',
  en: ' EXTRA EMPHASIS: Make the questioning melody unmistakably warm, expressive, and curious, zero flatness.',
};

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

// Parse RIFF/WAVE container safely into mono Int16 PCM + sampleRate (handles non-44-byte headers).
function decodeWavToPcm16(wavBuf) {
  if (wavBuf.length < 44 || wavBuf.toString('ascii', 0, 4) !== 'RIFF' || wavBuf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Response audio is not a valid RIFF/WAVE buffer');
  }
  let offset = 12;
  let rate = 24000;
  let channels = 1;
  let bits = 16;
  let dataBuf = null;
  while (offset + 8 <= wavBuf.length) {
    const id = wavBuf.toString('ascii', offset, offset + 4);
    const size = wavBuf.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = Math.min(wavBuf.length, start + size);
    if (id === 'fmt ' && size >= 16) {
      channels = wavBuf.readUInt16LE(start + 2);
      rate = wavBuf.readUInt32LE(start + 4);
      bits = wavBuf.readUInt16LE(start + 14);
    } else if (id === 'data') {
      dataBuf = wavBuf.subarray(start, end);
      break;
    }
    offset = start + size + (size % 2);
  }
  if (!dataBuf) throw new Error('WAV data chunk not found');
  if (bits !== 16) throw new Error(`Unsupported WAV bit depth: ${bits}`);
  if (channels === 1) return { pcm: dataBuf, rate };
  // Downmix multi-channel to mono without changing speed/pitch.
  const frames = Math.floor(dataBuf.length / (2 * channels));
  const mono = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) {
      sum += dataBuf.readInt16LE((i * channels + c) * 2);
    }
    mono.writeInt16LE(Math.round(sum / channels), i * 2);
  }
  return { pcm: mono, rate };
}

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

// Trim ONLY natural leading/trailing silence (and remove any non-audio C2PA/trailer
// spike at the final ~180ms if present). Zero speed/pitch alteration.
function cleanSilenceAndTrailer(rawPcmBuf, rate) {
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

  // Detect any fixed ~180ms trailer burst right before EOF (only scan last 0.25s).
  let cutFrame = nFrames;
  let trailerStripped = false;
  const tailStart = Math.max(0, nFrames - 18);
  let tailPeak = -90;
  let hasDeadZero = false;
  for (let f = tailStart; f < nFrames; f += 1) {
    if (db[f] > tailPeak) tailPeak = db[f];
    if (db[f] < -120) hasDeadZero = true;
  }
  if (tailPeak > -14 || hasDeadZero) {
    const lo = Math.max(0, nFrames - 24);
    const hi = Math.max(lo + 1, nFrames - 17);
    let bestFrame = Math.max(0, nFrames - 20);
    let bestDb = 0;
    for (let f = hi; f >= lo; f -= 1) {
      if (db[f] < bestDb) { bestDb = db[f]; bestFrame = f; }
    }
    cutFrame = bestFrame;
    trailerStripped = true;
  }

  // Trim pure silence (< -48 dB) keeping 60ms natural decay so final consonant is untouched.
  let lastVoiced = cutFrame - 1;
  while (lastVoiced > 0 && db[lastVoiced] < -48) lastVoiced -= 1;
  const endFrame = Math.min(cutFrame, lastVoiced + 6);

  let firstVoiced = 0;
  while (firstVoiced < endFrame && db[firstVoiced] < -46) firstVoiced += 1;
  const startFrame = Math.max(0, firstVoiced - 3);

  const s0 = startFrame * fr;
  const s1 = Math.max(s0 + fr, Math.min(count, endFrame * fr));
  const core = x.slice(s0, s1);

  // Subtle 15ms cosine fade-in and 35ms cosine fade-out on natural silence boundary.
  const fi = Math.min(Math.floor(0.015 * rate), Math.floor(core.length / 4));
  const fo = Math.min(Math.floor(0.035 * rate), Math.floor(core.length / 4));
  for (let i = 0; i < fi; i += 1) core[i] *= 0.5 * (1 - Math.cos(Math.PI * (i / fi)));
  for (let i = 0; i < fo; i += 1) core[core.length - fo + i] *= 0.5 * (1 + Math.cos(Math.PI * (i / fo)));

  // Pad with clean 40ms lead + 100ms tail silence.
  const leadPad = Math.floor(0.04 * rate);
  const tailPad = Math.floor(0.10 * rate);
  const out = new Float32Array(leadPad + core.length + tailPad);
  out.set(core, leadPad);
  return { samples: out, rate, finalSec: out.length / rate, trailerStripped };
}

function runFfmpegStderr(args) {
  const { spawnSync } = require('child_process');
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`ffmpeg failed (${r.status}): ${(r.stderr || '').slice(-400)}`);
  }
  return r.stderr || '';
}

function encodeTwoPassLoudnorm(inWavPath, outMp3Path) {
  const nullTarget = process.platform === 'win32' ? 'NUL' : '/dev/null';
  const stderr1 = runFfmpegStderr([
    '-hide_banner', '-i', inWavPath,
    '-af', 'loudnorm=I=-14.0:TP=-1.5:LRA=11:print_format=json',
    '-f', 'null', nullTarget,
  ]);
  const jsonMatch = stderr1.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/);
  if (!jsonMatch) throw new Error('Could not parse FFmpeg loudnorm pass 1 JSON');
  const m = JSON.parse(jsonMatch[0]);

  const filter2 = [
    'loudnorm=I=-14.0:TP=-1.5:LRA=11',
    `measured_I=${m.input_i}`,
    `measured_LRA=${m.input_lra}`,
    `measured_TP=${m.input_tp}`,
    `measured_thresh=${m.input_thresh}`,
    `offset=${m.target_offset}`,
    'linear=true',
    'print_format=json',
  ].join(':');

  const stderr2 = runFfmpegStderr([
    '-y', '-hide_banner', '-i', inWavPath,
    '-af', filter2,
    '-ac', '1', '-ar', '44100', '-b:a', '128k',
    outMp3Path,
  ]);
  const outMatch = stderr2.match(/\{[\s\S]*?"output_i"[\s\S]*?\}/);
  const m2 = outMatch ? JSON.parse(outMatch[0]) : {};
  return {
    outputI: m2.output_i || 'n/a',
    outputTp: m2.output_tp || 'n/a',
  };
}

function measureMp3TailDb(mp3Path) {
  const pcm = execFileSync('ffmpeg', [
    '-v', 'error', '-i', mp3Path, '-f', 's16le', '-ac', '1', '-ar', '24000', '-',
  ]);
  const n = Math.floor(pcm.length / 2);
  const tailN = Math.min(n, Math.floor(0.08 * 24000));
  let sumSq = 0;
  for (let i = n - tailN; i < n; i += 1) {
    const v = pcm.readInt16LE(i * 2) / 32768;
    sumSq += v * v;
  }
  return 20 * Math.log10(Math.sqrt(sumSq / Math.max(1, tailN)) + 1e-9);
}

// Split a continuous multi-question PCM buffer at natural silence valleys into
// N standalone single-sentence segments (zero speed/pitch alteration).
function splitByNaturalSilence(pcmBuf, rate, expectedCount) {
  const count = Math.floor(pcmBuf.length / 2);
  const x = new Float32Array(count);
  for (let i = 0; i < count; i += 1) x[i] = pcmBuf.readInt16LE(i * 2) / 32768;

  const fr = Math.max(1, Math.floor(rate * 0.01)); // 10ms frames
  const nFrames = Math.floor(count / fr);
  const db = new Float32Array(nFrames);
  for (let f = 0; f < nFrames; f += 1) {
    let sum = 0;
    const base = f * fr;
    for (let k = 0; k < fr; k += 1) { const v = x[base + k]; sum += v * v; }
    db[f] = 20 * Math.log10(Math.sqrt(sum / fr) + 1e-9);
  }

  // Find contiguous silent runs (< -38 dB) strictly inside the audio.
  let firstSpeech = 0;
  while (firstSpeech < nFrames && db[firstSpeech] < -42) firstSpeech += 1;
  let lastSpeech = nFrames - 1;
  while (lastSpeech > firstSpeech && db[lastSpeech] < -42) lastSpeech -= 1;

  const gaps = [];
  let f = firstSpeech;
  while (f < lastSpeech) {
    if (db[f] < -38) {
      const start = f;
      while (f < lastSpeech && db[f] < -38) f += 1;
      const len = f - start;
      if (len >= 22) { // >= 220ms pause
        gaps.push({ start, end: f, len, mid: Math.floor((start + f) / 2) });
      }
    } else {
      f += 1;
    }
  }

  const neededSplits = expectedCount - 1;
  if (gaps.length < neededSplits) {
    throw new Error(`Found only ${gaps.length} silence gaps (>=220ms), needed ${neededSplits}`);
  }
  // Pick the N-1 longest pauses and sort chronologically.
  const splitPoints = gaps
    .sort((a, b) => b.len - a.len)
    .slice(0, neededSplits)
    .sort((a, b) => a.mid - b.mid)
    .map((g) => g.mid * fr);

  const bounds = [0, ...splitPoints, count];
  const segments = [];
  for (let i = 0; i < expectedCount; i += 1) {
    const segSamples = pcmBuf.subarray(bounds[i] * 2, bounds[i + 1] * 2);
    segments.push(segSamples);
  }
  return segments;
}

async function fetchRawInteractionPcm({ apiKey, model, voice, lang, text, styleOverride, take2 }) {
  const baseStyle = styleOverride || STYLES[lang] || STYLES.en;
  const style = take2 ? `${baseStyle}${TAKE2_BOOST[lang] || TAKE2_BOOST.en}` : baseStyle;

  // Exact /v1beta/interactions payload — style ONLY inside annotations.
  const body = {
    model,
    input: [{
      type: 'user_input',
      content: [{
        type: 'text',
        text,
        annotations: [{ type: 'speech_metadata', style }],
      }],
    }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ voice }] },
  };

  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    });
    if (res.status === 429 || res.status >= 500) {
      const errTxt = (await res.text()).slice(0, 300).replace(/\s+/g, ' ');
      lastErr = new Error(`HTTP ${res.status}: ${errTxt}`);
      if (/per day|retry in \d+h/i.test(errTxt)) throw lastErr;
      const waitMs = res.status === 429 ? 15000 * (attempt + 1) : 2500 * (attempt + 1);
      console.log(`  rate/server ${res.status} on ${lang}, waiting ${Math.round(waitMs / 1000)}s...`);
      await new Promise((r) => setTimeout(r, waitMs));
      continue;
    }
    const json = await res.json();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${JSON.stringify(json.error || json).slice(0, 300)}`);
    }
    const allContents = [
      ...(json.steps || []).flatMap((s) => s.content || []),
      ...(json.outputs || []),
    ];
    const audioPart = allContents.find((c) => c && c.type === 'audio' && c.data);
    if (!audioPart) {
      throw new Error(`No audio part in interactions response: ${JSON.stringify(json).slice(0, 260)}`);
    }
    const rawBuf = Buffer.from(audioPart.data, 'base64');
    const mime = String(audioPart.mime_type || audioPart.mimeType || 'audio/wav').toLowerCase();
    if (mime.includes('wav') || rawBuf.toString('ascii', 0, 4) === 'RIFF') {
      return decodeWavToPcm16(rawBuf);
    }
    return { pcm: rawBuf, rate: Number(/rate=(\d+)/.exec(mime)?.[1] || 24000) };
  }
  throw lastErr || new Error('TTS synthesis failed');
}

function finalizePcmSegmentToMp3(pcmBuf, rate, lang, outPath) {
  const cleaned = cleanSilenceAndTrailer(pcmBuf, rate);
  const tmpWav = path.join(os.tmpdir(), `ainur_int_${lang}_${Date.now()}_${Math.random().toString(36).slice(2)}.wav`);
  fs.writeFileSync(tmpWav, wrapWav(cleaned.samples, cleaned.rate));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let normStats;
  try {
    normStats = encodeTwoPassLoudnorm(tmpWav, outPath);
  } finally {
    try { fs.unlinkSync(tmpWav); } catch { /* ignore */ }
  }
  const stat = fs.statSync(outPath);
  const tailDb = measureMp3TailDb(outPath);
  if (tailDb > -42) {
    throw new Error(`Tail noise check failed (${tailDb.toFixed(1)} dB) on ${outPath}`);
  }
  return {
    bytes: stat.size,
    finalSec: cleaned.finalSec,
    tailDb,
    trailerStripped: cleaned.trailerStripped,
    lufs: normStats.outputI,
    tp: normStats.outputTp,
  };
}

async function synthesizeViaInteractions({ apiKey, model, voice, lang, text, styleOverride, take2, outPath }) {
  const { pcm, rate } = await fetchRawInteractionPcm({ apiKey, model, voice, lang, text, styleOverride, take2 });
  return finalizePcmSegmentToMp3(pcm, rate, lang, outPath);
}

function getArg(args, name, fallback = null) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

(async () => {
  const args = process.argv.slice(2);
  const model = getArg(args, '--model', DEFAULT_MODEL);
  const voice = getArg(args, '--voice', DEFAULT_VOICE);
  const take2 = args.includes('--take2');
  const apiKey = loadApiKey();

  // One-call multi-sentence split mode (saves quota + preserves natural lively cadence):
  //   --split-batch --lang az --items "photo_1=Şəkildə nə görürsən?|photo_2=..." --out-dir ...
  if (args.includes('--split-batch')) {
    const lang = getArg(args, '--lang', 'az');
    const outDir = path.resolve(getArg(args, '--out-dir', path.join(OUT_ROOT, lang)));
    const itemsRaw = getArg(args, '--items', '');
    const items = itemsRaw.split('|').filter(Boolean).map((pair) => {
      const eq = pair.indexOf('=');
      return { name: pair.slice(0, eq).trim(), text: pair.slice(eq + 1).trim() };
    });
    if (!items.length) throw new Error('--items is required for --split-batch');
    const combinedText = items.map((it) => it.text).join(' <short pause> ');
    console.log(`1-call batch (${items.length} clips) via /v1beta/interactions (model=${model}, voice=${voice}, lang=${lang})...`);
    const { pcm, rate } = await fetchRawInteractionPcm({ apiKey, model, voice, lang, text: combinedText, take2 });
    const segments = splitByNaturalSilence(pcm, rate, items.length);
    for (let i = 0; i < items.length; i += 1) {
      const outPath = path.join(outDir, `${items[i].name}.mp3`);
      const r = finalizePcmSegmentToMp3(segments[i], rate, lang, outPath);
      console.log(
        `  ok   ${items[i].name}.mp3 (${r.finalSec.toFixed(2)}s, ${(r.bytes / 1024).toFixed(1)} KB, ` +
        `LUFS=${r.lufs}, TP=${r.tp} dBTP, tail=${r.tailDb.toFixed(1)} dB)  <- "${items[i].text}"`,
      );
    }
    return;
  }

  // Single ad-hoc test mode: --test --lang az --text "..." --out ...
  if (args.includes('--test')) {
    const lang = getArg(args, '--lang', 'az');
    const text = getArg(args, '--text', 'Şəkildə nə görürsən? Şəkli necə təsvir edərdin?');
    const outPath = path.resolve(getArg(args, '--out', path.join(OUT_ROOT, lang, 'test-question.mp3')));
    const styleOverride = getArg(args, '--style', null);
    console.log(`Test TTS via /v1beta/interactions (model=${model}, voice=${voice}, lang=${lang}, take2=${take2})...`);
    const r = await synthesizeViaInteractions({ apiKey, model, voice, lang, text, styleOverride, take2, outPath });
    console.log(
      `  ok   ${outPath} (${r.finalSec.toFixed(2)}s, ${(r.bytes / 1024).toFixed(1)} KB, ` +
      `LUFS=${r.lufs}, TP=${r.tp} dBTP, tail=${r.tailDb.toFixed(1)} dB, trailerStripped=${r.trailerStripped})`,
    );
    return;
  }

  const only = getArg(args, '--only', null);
  const skipSet = new Set((getArg(args, '--skip', '') || '').split(',').filter(Boolean));
  const force = args.includes('--force');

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

  console.log(`Generating ${tasks.length} studio clips via /v1beta/interactions (model=${model}, voice=${voice})...`);
  let totalBytes = 0;
  let generated = 0;
  for (const t of tasks) {
    if (!force && fs.existsSync(t.outPath) && fs.statSync(t.outPath).size > 2000 && measureMp3TailDb(t.outPath) <= -45) {
      totalBytes += fs.statSync(t.outPath).size;
      console.log(`  skip ${t.key} (clean)`);
      continue;
    }
    const r = await synthesizeViaInteractions({ apiKey, model, voice, lang: t.lang, text: t.text, take2, outPath: t.outPath });
    totalBytes += r.bytes;
    generated += 1;
    console.log(
      `  ok   ${t.key} (${r.finalSec.toFixed(2)}s, ${(r.bytes / 1024).toFixed(1)} KB, ` +
      `LUFS=${r.lufs}, TP=${r.tp} dBTP, tail=${r.tailDb.toFixed(1)} dB, trailerStripped=${r.trailerStripped})`,
    );
    await new Promise((res) => setTimeout(res, 4500));
  }
  console.log(`Done: ${generated} generated, total size ${(totalBytes / 1024).toFixed(1)} KB`);
})().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
