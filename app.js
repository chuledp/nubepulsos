// Colchón-Matriz 32× 1-Bit Simulator — UI, Bonnell Dithering, Acoustic Chain & Web MIDI
import { createSyncBus } from './sync-bus.js';

const BONNELL_COLS = 11;
const BONNELL_ROWS = 22;
const NUM_SPK = 32;

// State
const state = {
  audioOn: false,
  audioIn3D: false,        // True when 3D Gallery owns audio playback (2D acts as live console)
  orientation: 'vertical', // 'vertical' | 'horizontal'
  mode: 'cloud',           // 'cloud' | 'freq' | 'wav'
  freqSubMode: 'chord2d',
  pattern: 'dither_grad',
  editMode: false,
  speakers: [],            // Array of { col, row } (length <= 32)
  activity: new Float32Array(NUM_SPK),
  activeCount: 0,
  peakActive: 0,
  scope: new Float32Array(128),
  listenerX: 0.5,
  listenerY: 0.5,
  listenerDist: 1.4,
  soloSpeaker: -1,
  draggingListener: false,
  wavPreset: 'voice',
  wavDacMode: 'dither',
  wavPlaying: true,
  lastCustomWav: null,     // { buffer, sampleRate, name }
  midiAccess: null,
  selectedMidiId: '',
  // Cached geometry for hit-testing on canvas
  frameRect: { x: 0, y: 0, w: 100, h: 100 },
};

// Audio graph references
let audioCtx = null;
let workletNode = null;
let idealGain = null;
let mylarGain = null;
let springDryGain = null;
let springWetGain = null;
let masterGainNode = null;

// DOM refs
const el = {
  btnPower: document.getElementById('btnPower'),
  btnVertical: document.getElementById('btnVertical'),
  btnHorizontal: document.getElementById('btnHorizontal'),
  btnExport: document.getElementById('btnExport'),
  syncBadge2D: document.getElementById('syncBadge2D'),
  btnEditPattern: document.getElementById('btnEditPattern'),
  canvas: document.getElementById('mattressCanvas'),
  scopeCanvas: document.getElementById('scopeCanvas'),
  audioDot: document.getElementById('audioDot'),
  audioStatus: document.getElementById('audioStatus'),
  hudDist: document.getElementById('hudDist'),
  hudSolo: document.getElementById('hudSolo'),
  spkCountBadge: document.getElementById('spkCountBadge'),
  canvasHint: document.getElementById('canvasHint'),
  mActive: document.getElementById('mActive'),
  mAmps: document.getElementById('mAmps'),
  mWatts: document.getElementById('mWatts'),
  // Mode 1
  cloudDensity: document.getElementById('cloudDensity'),
  outCloudDensity: document.getElementById('outCloudDensity'),
  cloudPulseMs: document.getElementById('cloudPulseMs'),
  outCloudPulseMs: document.getElementById('outCloudPulseMs'),
  cloudMicroPitch: document.getElementById('cloudMicroPitch'),
  outCloudMicroPitch: document.getElementById('outCloudMicroPitch'),
  cloudSpread: document.getElementById('cloudSpread'),
  outCloudSpread: document.getElementById('outCloudSpread'),
  // Mode 2
  freqBase: document.getElementById('freqBase'),
  outFreqBase: document.getElementById('outFreqBase'),
  freqSpread: document.getElementById('freqSpread'),
  outFreqSpread: document.getElementById('outFreqSpread'),
  freqDuty: document.getElementById('freqDuty'),
  outFreqDuty: document.getElementById('outFreqDuty'),
  // Mode 3
  wavDropzone: document.getElementById('wavDropzone'),
  wavFileInput: document.getElementById('wavFileInput'),
  btnWavPlay: document.getElementById('btnWavPlay'),
  wavTemporalMs: document.getElementById('wavTemporalMs'),
  outWavTemporalMs: document.getElementById('outWavTemporalMs'),
  wavDacRate: document.getElementById('wavDacRate'),
  outWavDacRate: document.getElementById('outWavDacRate'),
  wavDrive: document.getElementById('wavDrive'),
  outWavDrive: document.getElementById('outWavDrive'),
  // Acoustics
  btnNear: document.getElementById('btnNear'),
  btnFar: document.getElementById('btnFar'),
  listenerDist: document.getElementById('listenerDist'),
  outListenerDist: document.getElementById('outListenerDist'),
  mylarMix: document.getElementById('mylarMix'),
  outMylarMix: document.getElementById('outMylarMix'),
  springMix: document.getElementById('springMix'),
  outSpringMix: document.getElementById('outSpringMix'),
  masterGain: document.getElementById('masterGain'),
  outMasterGain: document.getElementById('outMasterGain'),
  // MIDI
  midiSelect: document.getElementById('midiSelect'),
  midiStatus: document.getElementById('midiStatus'),
  midiLast: document.getElementById('midiLast'),
  kbdStrip: document.getElementById('kbdStrip'),
};

const ctx = el.canvas.getContext('2d');
const scopeCtx = el.scopeCanvas.getContext('2d');

// ==================== DITHERING & PATTERN GENERATORS ====================

function generatePattern(type) {
  const pts = [];
  const used = new Set();
  const key = (c, r) => `${c},${r}`;

  if (type === 'grid_4x8') {
    const cols = [1, 4, 6, 9];
    const rows = [1, 4, 7, 10, 12, 15, 18, 20];
    for (const r of rows) {
      for (const c of cols) {
        pts.push({ col: c, row: r });
      }
    }
    return pts;
  }

  if (type === 'quasi_grid') {
    // Organic quasi-grid ("casi grilla"): covers the entire 11x22 Bonnell mattress evenly
    // like a 4x8 grid, but gently staggered/jittered by +-1 coil so rows & columns breathe
    // naturally without stiff military alignment or large empty gaps.
    const baseCols = [1, 4, 6, 9];
    const baseRows = [1, 4, 7, 10, 13, 16, 18, 20];
    const offsets = [
      // Subtle curated organic offsets (dc, dr) per cell for balanced full-mattress rhythm
      [ 0,  0], [-1,  1], [ 1,  0], [ 0,  1],
      [ 1,  0], [ 0, -1], [-1,  1], [-1,  0],
      [-1,  1], [ 1,  0], [ 0,  0], [ 1, -1],
      [ 0, -1], [-1,  0], [ 1,  1], [ 0,  0],
      [ 1,  0], [ 0,  1], [-1, -1], [-1,  1],
      [-1,  0], [ 1, -1], [ 0,  1], [ 1,  0],
      [ 0,  1], [-1,  0], [ 1,  0], [ 0, -1],
      [ 1,  0], [ 0,  1], [-1,  0], [ 0,  1],
    ];
    let idx = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 4; c++) {
        const [dc, dr] = offsets[idx++];
        const col = Math.max(0, Math.min(BONNELL_COLS - 1, baseCols[c] + dc));
        const row = Math.max(0, Math.min(BONNELL_ROWS - 1, baseRows[r] + dr));
        pts.push({ col, row });
      }
    }
    return pts;
  }

  // Deterministic pseudo-random helper so presets are reproducible and balanced
  let seed = type === 'random' ? (Date.now() & 0xfffffff) : 421337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  // Weighted blue-noise / Bayer-style error-diffusion placement onto 11x22 Bonnell grid
  // Build density map for each coil (col, row)
  const candidates = [];
  for (let r = 0; r < BONNELL_ROWS; r++) {
    for (let c = 0; c < BONNELL_COLS; c++) {
      const nx = c / (BONNELL_COLS - 1); // 0..1
      const ny = r / (BONNELL_ROWS - 1); // 0..1 (0=top, 1=bottom)
      let weight = 0.5;
      if (type === 'dither_grad') {
        // Error-diffusion gradient: denser at bottom-left, airy toward top-right
        weight = Math.pow(ny * 0.78 + (1 - nx) * 0.22, 1.45) + 0.08;
      } else if (type === 'dither_radial') {
        // Dense organic halo in the center (ideal for horizontal sky / head focus)
        const dx = (nx - 0.5) * 1.1;
        const dy = (ny - 0.5) * 1.45;
        const dist = Math.sqrt(dx * dx + dy * dy);
        weight = Math.exp(-dist * dist * 3.1) + 0.06;
      } else if (type === 'dither_wave') {
        // Sculptural wave ribbon meandering along the mattress
        const waveX = 0.5 + 0.34 * Math.sin(ny * Math.PI * 2.4 - 0.4);
        const dist = Math.abs(nx - waveX);
        weight = Math.exp(-dist * dist * 14.0) + 0.05;
      } else {
        weight = 1.0;
      }
      candidates.push({ col: c, row: r, weight });
    }
  }

  // Select 32 nodes using Mitchell's best-candidate blue-noise + density weighting
  for (let i = 0; i < NUM_SPK; i++) {
    let best = null;
    let bestScore = -1e9;

    // Sample 45 weighted candidates and pick the one with best min-distance & weight
    for (let t = 0; t < 45; t++) {
      const cand = candidates[Math.floor(rand() * candidates.length)];
      if (used.has(key(cand.col, cand.row))) continue;

      let minDist = 100;
      for (const p of pts) {
        const dc = cand.col - p.col;
        const dr = cand.row - p.row;
        const d = Math.sqrt(dc * dc + dr * dr);
        if (d < minDist) minDist = d;
      }

      // Balance density weight with blue-noise spacing (avoid ugly clumps unless weight is very high)
      const spacingTerm = Math.min(minDist, 3.6) * 0.45;
      const score = cand.weight * 1.9 + spacingTerm + rand() * 0.22;
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    if (best) {
      used.add(key(best.col, best.row));
      pts.push({ col: best.col, row: best.row });
    }
  }

  return pts;
}

function getNormalizedPositions() {
  const xs = new Float32Array(NUM_SPK);
  const ys = new Float32Array(NUM_SPK);
  for (let i = 0; i < NUM_SPK; i++) {
    const p = state.speakers[i] || { col: 5, row: 10 };
    if (state.orientation === 'vertical') {
      xs[i] = p.col / (BONNELL_COLS - 1);
      ys[i] = p.row / (BONNELL_ROWS - 1);
    } else {
      // Rotate 90 degrees for horizontal hanging (row becomes X along 1.90m length)
      xs[i] = p.row / (BONNELL_ROWS - 1);
      ys[i] = 1.0 - p.col / (BONNELL_COLS - 1);
    }
  }
  return { x: xs, y: ys };
}

function syncPositionsToDSP() {
  if (!workletNode) return;
  const { x, y } = getNormalizedPositions();
  workletNode.port.postMessage({ type: 'positions', x, y });
}

// ==================== BUILT-IN TEST AUDIO GENERATORS (FOR MODE 3 WAV DAC) ====================

function createTestWav(preset) {
  const sr = 22050;
  let dur = 4.0;
  if (preset === 'c64') dur = 3.2;
  if (preset === 'beat') dur = 2.0;
  const len = Math.floor(sr * dur);
  const buf = new Float32Array(len);

  if (preset === 'voice') {
    // Synthesized talking/singing formant vowel sequence ("A - E - I - O - U - A")
    const vowels = [
      { f1: 730, f2: 1090, f3: 2440, f0: 138 }, // A
      { f1: 530, f2: 1840, f3: 2480, f0: 155 }, // E
      { f1: 270, f2: 2290, f3: 3010, f0: 165 }, // I
      { f1: 570, f2: 840, f3: 2410, f0: 147 },  // O
      { f1: 300, f2: 870, f3: 2240, f0: 130 },  // U
      { f1: 700, f2: 1150, f3: 2500, f0: 124 }, // A
    ];
    let phase = 0;
    // Simple 3-band biquad-style resonator states
    let r1y1 = 0, r1y2 = 0, r2y1 = 0, r2y2 = 0, r3y1 = 0, r3y2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const seg = (t / dur) * (vowels.length - 1);
      const idx = Math.min(vowels.length - 2, Math.floor(seg));
      const frac = seg - idx;
      const v0 = vowels[idx], v1 = vowels[idx + 1];
      const f1 = v0.f1 + (v1.f1 - v0.f1) * frac;
      const f2 = v0.f2 + (v1.f2 - v0.f2) * frac;
      const f3 = v0.f3 + (v1.f3 - v0.f3) * frac;
      const vibrato = 1 + 0.018 * Math.sin(2 * Math.PI * 5.4 * t);
      const f0 = (v0.f0 + (v1.f0 - v0.f0) * frac) * vibrato;

      phase += f0 / sr;
      if (phase >= 1) phase -= 1;
      // Glottal pulse train (rich harmonics)
      const glottal = (2 * phase - 1) * (phase < 0.35 ? 1.0 : 0.25);

      const res = (x, fc, bw, y1, y2) => {
        const r = Math.exp(-Math.PI * bw / sr);
        const a1 = -2 * r * Math.cos(2 * Math.PI * fc / sr);
        const a2 = r * r;
        const y = (1 - r) * x - a1 * y1 - a2 * y2;
        return [y, y1];
      };

      const o1 = res(glottal, f1, 80, r1y1, r1y2); r1y1 = o1[0]; r1y2 = o1[1];
      const o2 = res(glottal, f2, 110, r2y1, r2y2); r2y1 = o2[0]; r2y2 = o2[1];
      const o3 = res(glottal, f3, 150, r3y1, r3y2); r3y1 = o3[0]; r3y2 = o3[1];

      // Syllabic amplitude envelope
      const env = 0.25 + 0.75 * Math.pow(Math.sin(Math.PI * ((t * 1.5) % 1)), 0.45);
      buf[i] = Math.tanh((r1y1 * 1.1 + r2y1 * 0.9 + r3y1 * 0.5) * 2.2 * env);
    }
  } else if (preset === 'c64') {
    // Classic C64 fast chord arpeggio + bassline
    const chords = [
      [220, 261.63, 329.63, 440],     // Am
      [174.61, 220, 261.63, 349.23],  // F
      [130.81, 196, 261.63, 329.63],  // C
      [196, 246.94, 293.66, 392],     // G
    ];
    let pLead = 0, pBass = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const chordIdx = Math.floor((t / dur) * 4) % 4;
      const arpIdx = Math.floor(t * 20) % 4;
      const fLead = chords[chordIdx][arpIdx] * 2;
      const fBass = chords[chordIdx][0] * 0.5;
      pLead = (pLead + fLead / sr) % 1;
      pBass = (pBass + fBass / sr) % 1;
      const pw = 0.25 + 0.2 * Math.sin(t * 3.0);
      const lead = pLead < pw ? 0.55 : -0.55;
      const bass = (2 * Math.abs(2 * pBass - 1) - 1) * 0.45;
      buf[i] = Math.tanh((lead + bass) * 0.95);
    }
  } else if (preset === 'pad') {
    // Warm evolving minor-9 chord
    const freqs = [146.83, 220.0, 261.63, 329.63, 440.0, 493.88];
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let sum = 0;
      for (let k = 0; k < freqs.length; k++) {
        const det = 1 + 0.004 * Math.sin(t * (0.6 + k * 0.23));
        sum += Math.sin(2 * Math.PI * freqs[k] * det * t) * (0.28 / (1 + k * 0.15));
      }
      const env = Math.sin(Math.PI * (t / dur));
      buf[i] = Math.tanh(sum * (0.4 + 0.6 * env) * 1.4);
    }
  } else {
    // Punchy electronic beat (kick + snare + crisp hat)
    let noiseSeed = 9991;
    const nRand = () => {
      noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0;
      return (noiseSeed / 0x100000000) * 2 - 1;
    };
    const stepLen = Math.floor(sr * 0.125); // 120 BPM 16ths
    for (let i = 0; i < len; i++) {
      const step = Math.floor(i / stepLen) % 16;
      const localT = (i % stepLen) / sr;
      let s = 0;
      // Kick on 0, 6, 8, 11
      if (step === 0 || step === 6 || step === 8 || step === 11) {
        const f = 48 + 140 * Math.exp(-localT * 38);
        s += Math.sin(2 * Math.PI * f * localT) * Math.exp(-localT * 14) * 0.95;
      }
      // Snare on 4, 12
      if (step === 4 || step === 12) {
        s += (nRand() * 0.7 + Math.sin(2 * Math.PI * 195 * localT) * 0.4) * Math.exp(-localT * 22);
      }
      // Hat on every 2nd step
      if (step % 2 === 0 || step === 15) {
        s += nRand() * Math.exp(-localT * 65) * 0.45;
      }
      buf[i] = Math.tanh(s * 1.1);
    }
  }
  return { buffer: buf, sampleRate: sr };
}

// ==================== BONNELL SPRING REVERB IMPULSE RESPONSE ====================

function createBonnellSpringIR(context) {
  const sr = context.sampleRate;
  const dur = 1.45;
  const len = Math.floor(sr * dur);
  const ir = context.createBuffer(2, len, sr);

  // Synthesize characteristic metallic coiled-spring dispersion & dense modal ringing
  const modalFreqs = [295, 438, 612, 875, 1180, 1590, 2140, 2890, 3720];

  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let seed = ch === 0 ? 13579 : 24681;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0x100000000) * 2 - 1;
    };

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Fast metallic chirp/boing envelope + long shimmering steel tail
      const envNoise = Math.exp(-t * 3.6);
      const envModal = Math.exp(-t * 2.4);

      // Spring bounce echo train (every ~32ms with slight L/R offset)
      const echoPeriod = ch === 0 ? 0.031 : 0.034;
      const echoMod = 0.55 + 0.45 * Math.pow(Math.max(0, Math.sin((Math.PI * t) / echoPeriod)), 4);

      let modalSum = 0;
      for (let m = 0; m < modalFreqs.length; m++) {
        const f = modalFreqs[m] * (ch === 0 ? 1.0 : 1.013);
        // Subtle pitch dispersion chirp at very start of impulse (classic spring reverb boing!)
        const chirp = 1.0 + 0.14 * Math.exp(-t * 24.0);
        modalSum += Math.sin(2 * Math.PI * f * chirp * t + m * 1.7) * (0.14 / (1 + m * 0.25));
      }

      // Soft high-frequency damping over time
      const metallicNoise = rand() * 0.28 * envNoise * echoMod;
      // Slight pre-delay (~4ms)
      const fadeIn = Math.min(1, t / 0.004);
      data[i] = (metallicNoise + modalSum * envModal * echoMod) * fadeIn * 0.75;
    }
  }
  return ir;
}

// ==================== WEB AUDIO INITIALIZATION ====================

async function initAudio() {
  if (audioCtx) {
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    return;
  }

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();

  // Load AudioWorklet module (cache-busted so reloads always grab latest DSP)
  try {
    await audioCtx.audioWorklet.addModule(`./dsp-worklet.js?v=${Date.now()}`);
  } catch (err) {
    console.error('AudioWorklet error:', err);
    el.audioStatus.textContent = 'Error cargando AudioWorklet (usá servidor local HTTP)';
    el.audioDot.className = 'dot warn';
    throw err;
  }

  workletNode = new AudioWorkletNode(audioCtx, 'mattress-32-processor', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
  });

  workletNode.port.onmessage = (ev) => {
    const msg = ev.data;
    if (msg.type === 'telemetry') {
      state.activity = msg.activity;
      state.activeCount = msg.activeCount;
      state.peakActive = msg.peakActive !== undefined ? msg.peakActive : msg.activeCount;
      state.scope = msg.scope;
      updateTelemetryDOM();
    }
  };

  // Parallel speaker coloration: Ideal vs. 36mm Mylar 0.5W physical response
  idealGain = audioCtx.createGain();
  mylarGain = audioCtx.createGain();

  const mylarHP = audioCtx.createBiquadFilter();
  mylarHP.type = 'highpass';
  mylarHP.frequency.value = 370;
  mylarHP.Q.value = 0.85;

  const mylarPeak = audioCtx.createBiquadFilter();
  mylarPeak.type = 'peaking';
  mylarPeak.frequency.value = 2350;
  mylarPeak.Q.value = 1.25;
  mylarPeak.gain.value = 6.5;

  const mylarLP = audioCtx.createBiquadFilter();
  mylarLP.type = 'lowpass';
  mylarLP.frequency.value = 7800;
  mylarLP.Q.value = 0.7;

  const speakerSum = audioCtx.createGain();

  workletNode.connect(idealGain);
  idealGain.connect(speakerSum);

  workletNode.connect(mylarHP);
  mylarHP.connect(mylarPeak);
  mylarPeak.connect(mylarLP);
  mylarLP.connect(mylarGain);
  mylarGain.connect(speakerSum);

  // Bonnell Spring Reverb parallel wet/dry
  springDryGain = audioCtx.createGain();
  springWetGain = audioCtx.createGain();
  const convolver = audioCtx.createConvolver();
  convolver.buffer = createBonnellSpringIR(audioCtx);

  const springTone = audioCtx.createBiquadFilter();
  springTone.type = 'bandpass';
  springTone.frequency.value = 1350;
  springTone.Q.value = 0.55;

  const limiter = audioCtx.createDynamicsCompressor();
  limiter.threshold.value = -4;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;

  masterGainNode = audioCtx.createGain();

  speakerSum.connect(springDryGain);
  springDryGain.connect(limiter);

  speakerSum.connect(convolver);
  convolver.connect(springTone);
  springTone.connect(springWetGain);
  springWetGain.connect(limiter);

  limiter.connect(masterGainNode);
  masterGainNode.connect(audioCtx.destination);

  // Push initial state to DSP
  syncPositionsToDSP();
  workletNode.port.postMessage({ type: 'orientation', value: state.orientation });
  workletNode.port.postMessage({ type: 'mode', value: state.mode });
  workletNode.port.postMessage({
    type: 'listener',
    x: state.listenerX,
    y: state.listenerY,
    dist: state.listenerDist,
    solo: state.soloSpeaker,
  });
  pushAllParams();
  loadTestWavPreset(state.wavPreset);
  updateAcousticGains();
}

function getCurrentParamsObj() {
  return {
    cloudDensity: parseFloat(el.cloudDensity.value),
    cloudPulseMs: parseFloat(el.cloudPulseMs.value),
    cloudMicroPitch: parseFloat(el.cloudMicroPitch.value),
    cloudSpread: parseFloat(el.cloudSpread.value),
    freqBase: parseFloat(el.freqBase.value),
    freqSubMode: state.freqSubMode,
    freqSpread: parseFloat(el.freqSpread.value),
    freqDuty: parseFloat(el.freqDuty.value),
    wavDacRate: parseFloat(el.wavDacRate.value),
    wavDrive: parseFloat(el.wavDrive.value),
    wavTemporalMs: parseFloat(el.wavTemporalMs.value),
    wavDacMode: state.wavDacMode,
    wavPlaying: state.wavPlaying,
  };
}

function getCurrentAcousticsObj() {
  return {
    mylarMix: parseFloat(el.mylarMix.value),
    springMix: parseFloat(el.springMix.value),
    masterGain: parseFloat(el.masterGain.value),
  };
}

function updateAcousticGains(broadcast = true) {
  const ac = getCurrentAcousticsObj();
  if (audioCtx && idealGain && mylarGain && springDryGain && springWetGain && masterGainNode) {
    const now = audioCtx.currentTime;
    idealGain.gain.setTargetAtTime(1.0 - ac.mylarMix * 0.88, now, 0.02);
    mylarGain.gain.setTargetAtTime(ac.mylarMix * 1.15, now, 0.02);

    springDryGain.gain.setTargetAtTime(1.0 - ac.springMix * 0.35, now, 0.02);
    springWetGain.gain.setTargetAtTime(ac.springMix * 1.25, now, 0.02);

    const master = state.audioOn && !state.audioIn3D ? ac.masterGain : 0.0;
    masterGainNode.gain.setTargetAtTime(master, now, 0.02);
  }
  if (broadcast && syncBus) {
    syncBus.send('statePatch', { acoustics: ac });
  }
}

function pushAllParams(broadcast = true) {
  const params = getCurrentParamsObj();
  if (workletNode) {
    workletNode.port.postMessage({ type: 'params', params });
  }
  if (broadcast && syncBus) {
    syncBus.send('statePatch', { params });
  }
}

function loadTestWavPreset(preset, broadcast = true) {
  state.wavPreset = preset;
  state.lastCustomWav = null;
  const { buffer, sampleRate } = createTestWav(preset);
  if (workletNode) {
    workletNode.port.postMessage({ type: 'wavData', buffer, sampleRate });
  }
  if (broadcast && syncBus && syncBus.hasPeer()) {
    syncBus.send('wavTransfer', { buffer, sampleRate, name: `Preset: ${preset}` });
  }
}

async function loadUserAudioFile(file) {
  if (!file) return;
  try {
    const arr = await file.arrayBuffer();
    // Decode without hijacking 2D audio if 3D Gallery is currently the active audio output!
    const decodeCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const decoded = await decodeCtx.decodeAudioData(arr);
    if (!audioCtx && decodeCtx.close) decodeCtx.close();

    const len = decoded.length;
    const mono = new Float32Array(len);
    const ch0 = decoded.getChannelData(0);
    const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
    for (let i = 0; i < len; i++) {
      mono[i] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
    }
    state.lastCustomWav = { buffer: mono, sampleRate: decoded.sampleRate, name: file.name };

    if (!state.audioIn3D && !state.audioOn) {
      await togglePower(true);
    }
    if (workletNode) {
      workletNode.port.postMessage({ type: 'wavData', buffer: mono, sampleRate: decoded.sampleRate });
    }
    if (syncBus) {
      syncBus.send('wavTransfer', { buffer: mono, sampleRate: decoded.sampleRate, name: file.name });
    }

    el.wavDropzone.innerHTML = `Cargado: <strong>${file.name}</strong> (${(decoded.duration).toFixed(1)} s) — arrastrá otro para cambiar`;
    document.querySelectorAll('[data-wavpreset]').forEach((b) => b.classList.remove('active'));
    state.wavPlaying = true;
    el.btnWavPlay.textContent = 'Pausar';
    pushAllParams();
  } catch (err) {
    el.wavDropzone.textContent = 'No se pudo decodificar ese archivo de audio. Probá con WAV o MP3.';
    console.error(err);
  }
}

async function togglePower(forceOn = null, fromSync = false) {
  const next = forceOn !== null ? forceOn : !state.audioOn;
  if (next) {
    state.audioIn3D = false;
    await initAudio();
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    state.audioOn = true;
    el.btnPower.textContent = 'APAGAR AUDIO';
    el.btnPower.classList.add('active');
    el.audioDot.className = 'dot on';
    el.audioStatus.textContent = `Audio activo · ${audioCtx.sampleRate / 1000} kHz`;
    if (!fromSync && syncBus) {
      syncBus.send('audioOwner', { owner: '2d' });
    }
  } else {
    state.audioOn = false;
    el.btnPower.textContent = 'ENCENDER AUDIO';
    el.btnPower.classList.remove('active');
    if (state.audioIn3D) {
      el.audioDot.className = 'dot on';
      el.audioStatus.textContent = '🔗 Audio en Galería 3D (2D en modo consola)';
    } else {
      el.audioDot.className = 'dot';
      el.audioStatus.textContent = 'Audio en silencio';
    }
    if (!fromSync && !state.audioIn3D && syncBus) {
      syncBus.send('audioOwner', { owner: 'none' });
    }
  }
  updateAcousticGains(false);
}

// ==================== BONNELL CANVAS RENDERING & INTERACTION ====================

function getGridDims() {
  return state.orientation === 'vertical'
    ? { cols: BONNELL_COLS, rows: BONNELL_ROWS }
    : { cols: BONNELL_ROWS, rows: BONNELL_COLS };
}

function speakerToGridXY(spk) {
  if (state.orientation === 'vertical') {
    return { gx: spk.col, gy: spk.row };
  }
  return { gx: spk.row, gy: BONNELL_COLS - 1 - spk.col };
}

function gridXYToSpeaker(gx, gy) {
  if (state.orientation === 'vertical') {
    return { col: gx, row: gy };
  }
  return { col: BONNELL_COLS - 1 - gy, row: gx };
}

function drawMattress() {
  const dpr = window.devicePixelRatio || 1;
  const rect = el.canvas.getBoundingClientRect();
  if (el.canvas.width !== Math.round(rect.width * dpr) || el.canvas.height !== Math.round(rect.height * dpr)) {
    el.canvas.width = Math.round(rect.width * dpr);
    el.canvas.height = Math.round(rect.height * dpr);
  }

  const W = rect.width;
  const H = rect.height;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);

  // Frame proportions matching real 1-plaza Bonnell (0.90m x 1.90m)
  const isVert = state.orientation === 'vertical';
  const aspect = isVert ? 0.90 / 1.90 : 1.90 / 0.90;
  const padTop = isVert ? 56 : 74;
  const padBot = 36;
  const padSide = 44;

  let fw = W - padSide * 2;
  let fh = H - padTop - padBot;
  if (fw / fh > aspect) {
    fw = fh * aspect;
  } else {
    fh = fw / aspect;
  }
  const fx = (W - fw) * 0.5;
  const fy = padTop + (H - padTop - padBot - fh) * 0.5;
  state.frameRect = { x: fx, y: fy, w: fw, h: fh };

  // Draw subtle gallery ceiling line & steel suspension cables
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (isVert) {
    ctx.moveTo(fx + fw * 0.14, 0);
    ctx.lineTo(fx + fw * 0.14, fy);
    ctx.moveTo(fx + fw * 0.86, 0);
    ctx.lineTo(fx + fw * 0.86, fy);
  } else {
    // 4 subtle corner rigging wires hinting suspended overhead canopy
    ctx.moveTo(fx + 18, 0);
    ctx.lineTo(fx + 18, fy);
    ctx.moveTo(fx + fw - 18, 0);
    ctx.lineTo(fx + fw - 18, fy);
    ctx.setLineDash([4, 4]);
    ctx.moveTo(fx + 38, 0);
    ctx.lineTo(fx + 38, fy + fh);
    ctx.moveTo(fx + fw - 38, 0);
    ctx.lineTo(fx + fw - 38, fy + fh);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Wall/Floor drop shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.roundRect(fx + 12, fy + 14, fw, fh, 10);
  ctx.fill();

  // Outer perimeter steel border rod
  ctx.strokeStyle = '#78909c';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(fx, fy, fw, fh, 9);
  ctx.stroke();

  const { cols, rows } = getGridDims();
  const insetX = fw * 0.055;
  const insetY = fh * 0.04;
  const innerW = fw - insetX * 2;
  const innerH = fh - insetY * 2;
  const stepX = innerW / (cols - 1);
  const stepY = innerH / (rows - 1);
  const coilR = Math.min(stepX, stepY) * 0.44;

  // Draw helical connecting wires (steel Bonnell lattice)
  ctx.strokeStyle = 'rgba(100, 125, 145, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let r = 0; r < rows; r++) {
    const y = fy + insetY + r * stepY;
    ctx.moveTo(fx + insetX, y);
    ctx.lineTo(fx + insetX + innerW, y);
  }
  for (let c = 0; c < cols; c++) {
    const x = fx + insetX + c * stepX;
    ctx.moveTo(x, fy + insetY);
    ctx.lineTo(x, fy + insetY + innerH);
  }
  ctx.stroke();

  // Draw all 242 Bonnell coil spring rings
  ctx.strokeStyle = 'rgba(120, 144, 156, 0.42)';
  ctx.lineWidth = 1.1;
  for (let r = 0; r < rows; r++) {
    const cy = fy + insetY + r * stepY;
    for (let c = 0; c < cols; c++) {
      const cx = fx + insetX + c * stepX;
      ctx.beginPath();
      ctx.arc(cx, cy, coilR, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Draw fine copper wiring traces from each speaker down to ESP32 box at edge
  const boxX = fx + fw * 0.5;
  const boxY = fy + fh + 10;
  ctx.strokeStyle = 'rgba(217, 130, 43, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < state.speakers.length; i++) {
    const { gx, gy } = speakerToGridXY(state.speakers[i]);
    const sx = fx + insetX + gx * stepX;
    const sy = fy + insetY + gy * stepY;
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, fy + fh);
  }
  ctx.stroke();

  // Draw compact ESP32-S3 + 4× Drivers control box on bottom rail
  ctx.fillStyle = '#111820';
  ctx.strokeStyle = '#4dd0e1';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.roundRect(boxX - 58, boxY - 8, 116, 18, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#80deea';
  ctx.font = '600 9.5px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('ESP32-S3 · 4×DRV · POTES', boxX, boxY + 4);

  // Draw the 32 Mylar 36mm Speakers with live pulse glow!
  const isSpec = state.mode === 'wav' && state.wavDacMode === 'spectrogram';
  let rankMap = null;
  if (isSpec) {
    // Compute bottom-to-top rank (0..31) matching dsp-worklet's sortedByY
    const { y: ys } = getNormalizedPositions();
    const idxs = Array.from({ length: state.speakers.length }, (_, i) => i);
    idxs.sort((a, b) => ys[b] - ys[a]);
    rankMap = new Int32Array(state.speakers.length);
    for (let r = 0; r < idxs.length; r++) rankMap[idxs[r]] = r;

    // Subtle frequency-band guide labels along the left side of the frame
    const bandLabels = ['<450 Hz', '450–1.2k', '1.2–2.8k', '>2.8 kHz'];
    const bandColors = ['#f87171', '#fb923c', '#facc15', '#38bdf8'];
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'right';
    for (let b = 0; b < 4; b++) {
      const lyBand = fy + fh * (1 - (b + 0.5) / 4);
      ctx.fillStyle = bandColors[b];
      ctx.fillText(bandLabels[b], fx - 10, lyBand + 3);
    }
  }

  const bandPalette = [
    [248, 113, 113], // Band 0: Bass (warm red)
    [251, 146, 60],  // Band 1: Low-mid (amber/orange)
    [250, 204, 21],  // Band 2: Upper-mid/vocals (gold)
    [56, 189, 248],  // Band 3: Highs/air (cyan)
  ];

  const spkR = Math.max(6.5, coilR * 0.88);
  for (let i = 0; i < state.speakers.length; i++) {
    const { gx, gy } = speakerToGridXY(state.speakers[i]);
    const sx = fx + insetX + gx * stepX;
    const sy = fy + insetY + gy * stepY;
    const act = Math.min(1, state.activity[i] || 0);
    const isSolo = state.soloSpeaker === i;
    const rgb = isSpec ? bandPalette[Math.min(3, Math.floor(rankMap[i] / 8))] : [255, 175, 75];

    // Acoustic glow aura when pulsing
    if (act > 0.03) {
      const grad = ctx.createRadialGradient(sx, sy, spkR * 0.3, sx, sy, spkR * (2.2 + act * 1.4));
      grad.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${act * 0.85})`);
      grad.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(sx, sy, spkR * (2.2 + act * 1.4), 0, Math.PI * 2);
      ctx.fill();
    }

    // Speaker metal basket
    ctx.fillStyle = '#10161c';
    ctx.strokeStyle = isSolo
      ? '#4dd0e1'
      : (isSpec ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.5 + act * 0.5})` : (act > 0.15 ? '#ffbe6b' : '#b0bec5'));
    ctx.lineWidth = isSolo ? 2.4 : 1.5;
    ctx.beginPath();
    ctx.arc(sx, sy, spkR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Mylar diaphragm cone + bright pulse center
    ctx.fillStyle = act > 0.05
      ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.32 + act * 0.65})`
      : '#24303c';
    ctx.beginPath();
    ctx.arc(sx, sy, spkR * 0.66, 0, Math.PI * 2);
    ctx.fill();

    // Center voice coil cap
    ctx.fillStyle = act > 0.35 ? '#fff3e0' : '#64748b';
    ctx.beginPath();
    ctx.arc(sx, sy, spkR * 0.24, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw Virtual Listener / Ear Position Crosshair (unless in Edit Mode)
  if (!state.editMode) {
    const lx = fx + state.listenerX * fw;
    const ly = fy + state.listenerY * fh;
    const auraR = Math.max(18, Math.min(130, state.listenerDist * 55));

    // Listening field radius indicator
    ctx.strokeStyle = 'rgba(77, 208, 225, 0.32)';
    ctx.fillStyle = 'rgba(77, 208, 225, 0.05)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(lx, ly, auraR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    // Listener crosshair dot
    ctx.fillStyle = '#4dd0e1';
    ctx.strokeStyle = '#0c1014';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(lx, ly, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#a5f3fc';
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`OÍDO (${state.listenerDist.toFixed(2)}m)`, lx + 10, ly + 3);
  } else {
    // Edit mode subtle corner label
    ctx.fillStyle = '#f59e42';
    ctx.font = '700 11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('MODO EDICIÓN: Hacé click en cualquier aro para agregar / quitar parlantes', W * 0.5, fy - 14);
  }

  ctx.restore();
  drawScope();
  requestAnimationFrame(drawMattress);
}

function drawScope() {
  const w = el.scopeCanvas.width;
  const h = el.scopeCanvas.height;
  scopeCtx.fillStyle = '#0a0e12';
  scopeCtx.fillRect(0, 0, w, h);

  // Center line
  scopeCtx.strokeStyle = '#1e293b';
  scopeCtx.lineWidth = 1;
  scopeCtx.beginPath();
  scopeCtx.moveTo(0, h * 0.5);
  scopeCtx.lineTo(w, h * 0.5);
  scopeCtx.stroke();

  // Waveform
  scopeCtx.strokeStyle = '#f59e42';
  scopeCtx.lineWidth = 1.6;
  scopeCtx.beginPath();
  const s = state.scope;
  for (let i = 0; i < s.length; i++) {
    const x = (i / (s.length - 1)) * w;
    const y = h * 0.5 - s[i] * (h * 0.44);
    if (i === 0) scopeCtx.moveTo(x, y);
    else scopeCtx.lineTo(x, y);
  }
  scopeCtx.stroke();
}

function updateTelemetryDOM() {
  const k = state.activeCount;
  const peak = state.peakActive;
  // With 5V supply, ULN2803A (~1V drop), R=15Ω + 8Ω speaker = 23Ω -> 174 mA per active speaker
  const amps = k * 0.174;
  // Average power per speaker across all 32 speakers (each active speaker dissipates ~0.24W)
  const wattsAvg = (k / NUM_SPK) * 0.24;
  el.mActive.textContent = state.mode === 'wav' ? `${k} (p:${peak})` : `${k} / 32`;
  el.mAmps.textContent = `${amps.toFixed(2)} A`;
  el.mWatts.textContent = `${wattsAvg.toFixed(2)} W`;
}

// Canvas Pointer Events
function pointerToFrameNorm(ev) {
  const rect = el.canvas.getBoundingClientRect();
  const px = ev.clientX - rect.left;
  const py = ev.clientY - rect.top;
  const { x, y, w, h } = state.frameRect;
  return {
    px,
    py,
    nx: Math.max(0, Math.min(1, (px - x) / w)),
    ny: Math.max(0, Math.min(1, (py - y) / h)),
  };
}

el.canvas.addEventListener('pointerdown', async (ev) => {
  const { px, py, nx, ny } = pointerToFrameNorm(ev);
  const { x, y, w, h } = state.frameRect;
  const { cols, rows } = getGridDims();
  const insetX = w * 0.055;
  const insetY = h * 0.04;
  const stepX = (w - insetX * 2) / (cols - 1);
  const stepY = (h - insetY * 2) / (rows - 1);

  if (state.editMode) {
    // Snap to nearest Bonnell coil
    const gx = Math.max(0, Math.min(cols - 1, Math.round((px - (x + insetX)) / stepX)));
    const gy = Math.max(0, Math.min(rows - 1, Math.round((py - (y + insetY)) / stepY)));
    const { col, row } = gridXYToSpeaker(gx, gy);

    const existing = state.speakers.findIndex((s) => s.col === col && s.row === row);
    if (existing >= 0) {
      state.speakers.splice(existing, 1);
    } else if (state.speakers.length < NUM_SPK) {
      state.speakers.push({ col, row });
    } else {
      // Replace oldest speaker to keep exactly 32 smoothly
      state.speakers.shift();
      state.speakers.push({ col, row });
    }
    el.spkCountBadge.textContent = `${state.speakers.length} / 32`;
    state.pattern = 'custom';
    document.querySelectorAll('[data-pattern]').forEach((b) => b.classList.remove('active'));
    syncPositionsToDSP();
    if (syncBus) syncBus.send('statePatch', { pattern: 'custom', speakers: state.speakers });
    return;
  }

  // Check if user clicked directly on a speaker to ping it
  for (let i = 0; i < state.speakers.length; i++) {
    const { gx, gy } = speakerToGridXY(state.speakers[i]);
    const sx = x + insetX + gx * stepX;
    const sy = y + insetY + gy * stepY;
    if (Math.hypot(px - sx, py - sy) < 12) {
      if (state.audioIn3D) {
        syncBus.send('midiEvent', { kind: 'triggerSpeaker', index: i, velocity: 1.0 });
      } else {
        if (!state.audioOn) await togglePower(true);
        if (workletNode) workletNode.port.postMessage({ type: 'triggerSpeaker', index: i, velocity: 1.0 });
      }
      state.activity[i] = 1.0;
      break;
    }
  }

  // Start dragging listener position
  state.draggingListener = true;
  el.canvas.setPointerCapture(ev.pointerId);
  setListenerPos(nx, ny);
});

el.canvas.addEventListener('pointermove', (ev) => {
  if (!state.draggingListener) return;
  const { nx, ny } = pointerToFrameNorm(ev);
  setListenerPos(nx, ny);
});

el.canvas.addEventListener('pointerup', () => {
  state.draggingListener = false;
});

function setListenerPos(nx, ny) {
  state.listenerX = nx;
  state.listenerY = ny;
  if (workletNode) {
    workletNode.port.postMessage({ type: 'listener', x: nx, y: ny });
  }
}

function setListenerDist(dist) {
  state.listenerDist = dist;
  el.listenerDist.value = dist;
  el.outListenerDist.textContent = `${dist.toFixed(2)} m`;
  el.hudDist.textContent = `${dist.toFixed(2).replace('.', ',')} m`;

  const near = dist <= 0.14;
  el.btnNear.classList.toggle('active', near);
  el.btnFar.classList.toggle('active', dist >= 1.1 && dist <= 1.8);
  el.hudSolo.textContent = near
    ? 'Oreja pegada (1–2 parlantes dominan)'
    : '32 parlantes sumando en el aire';

  if (workletNode) {
    workletNode.port.postMessage({ type: 'listener', dist });
  }
}

// ==================== WEB MIDI + TEST KEYBOARD ====================

const KEY_NOTES = [
  { key: 'z', label: 'Z', note: 48, name: 'C3' },
  { key: 'x', label: 'X', note: 50, name: 'D3' },
  { key: 'c', label: 'C', note: 52, name: 'E3' },
  { key: 'v', label: 'V', note: 53, name: 'F3' },
  { key: 'b', label: 'B', note: 55, name: 'G3' },
  { key: 'n', label: 'N', note: 57, name: 'A3' },
  { key: 'm', label: 'M', note: 59, name: 'B3' },
  { key: ',', label: ',', note: 60, name: 'C4' },
];

function buildTestKeyboard() {
  el.kbdStrip.innerHTML = '';
  for (const item of KEY_NOTES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kbd-key';
    btn.dataset.note = item.note;
    btn.innerHTML = `${item.name}<br><small>${item.label}</small>`;
    btn.addEventListener('pointerdown', async () => {
      if (!state.audioIn3D && !state.audioOn) await togglePower(true);
      btn.classList.add('pressed');
      handleNoteOn(item.note, 110);
    });
    const up = () => {
      btn.classList.remove('pressed');
      if (workletNode) workletNode.port.postMessage({ type: 'midiNoteOff', note: item.note });
      if (syncBus) syncBus.send('midiEvent', { kind: 'noteOff', note: item.note });
    };
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointerleave', up);
    el.kbdStrip.appendChild(btn);
  }

  window.addEventListener('keydown', async (ev) => {
    if (ev.repeat || ev.target.tagName === 'INPUT') return;
    const item = KEY_NOTES.find((k) => k.key === ev.key.toLowerCase());
    if (!item) return;
    if (!state.audioIn3D && !state.audioOn) await togglePower(true);
    const btn = el.kbdStrip.querySelector(`[data-note="${item.note}"]`);
    if (btn) btn.classList.add('pressed');
    handleNoteOn(item.note, 110);
  });

  window.addEventListener('keyup', (ev) => {
    const item = KEY_NOTES.find((k) => k.key === ev.key.toLowerCase());
    if (!item) return;
    const btn = el.kbdStrip.querySelector(`[data-note="${item.note}"]`);
    if (btn) btn.classList.remove('pressed');
    if (workletNode) workletNode.port.postMessage({ type: 'midiNoteOff', note: item.note });
    if (syncBus) syncBus.send('midiEvent', { kind: 'noteOff', note: item.note });
  });
}

function noteToName(n) {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return `${names[n % 12]}${Math.floor(n / 12) - 1}`;
}

function freqToNoteLabel(hz) {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${Math.round(hz)} Hz (${noteToName(midi)})`;
}

function handleNoteOn(note, velocity) {
  el.midiLast.textContent = `NOTE ${noteToName(note)} (${note}) vel ${velocity}`;
  if (workletNode) workletNode.port.postMessage({ type: 'midiNoteOn', note, velocity });
  if (syncBus) syncBus.send('midiEvent', { kind: 'noteOn', note, velocity });
  if (state.mode === 'freq') {
    const hz = Math.max(15, Math.min(520, 440 * Math.pow(2, (note - 69) / 12)));
    el.freqBase.value = Math.round(hz);
    el.outFreqBase.textContent = freqToNoteLabel(hz);
    pushAllParams();
  }
}

function handleMidiCC(cc, val) {
  const norm = val / 127;
  el.midiLast.textContent = `CC ${cc} → ${val}`;
  if (cc === 1) {
    // Mod wheel: Cloud Density / Freq Spread / WAV DAC Rate
    if (state.mode === 'cloud') {
      const d = 0.5 + norm * 379.5;
      el.cloudDensity.value = d;
      el.outCloudDensity.textContent = `${d.toFixed(1)} pulsos/s`;
    } else if (state.mode === 'freq') {
      el.freqSpread.value = norm;
      el.outFreqSpread.textContent = `${Math.round(norm * 100)}%`;
    } else {
      const rate = Math.round((3500 + norm * 20500) / 250) * 250;
      el.wavDacRate.value = rate;
      el.outWavDacRate.textContent = `${(rate / 1000).toFixed(1)} kHz`;
    }
    pushAllParams();
  } else if (cc === 74) {
    // Brightness/Filter CC: Pulse Width / Duty
    if (state.mode === 'cloud') {
      const ms = 0.1 + norm * 3.9;
      el.cloudPulseMs.value = ms;
      el.outCloudPulseMs.textContent = `${ms.toFixed(2)} ms`;
    } else {
      const duty = 0.02 + norm * 0.48;
      el.freqDuty.value = duty;
      el.outFreqDuty.textContent = `${Math.round(duty * 100)}%`;
    }
    pushAllParams();
  } else if (cc === 91) {
    // Reverb CC -> Bonnell Spring Reverb
    el.springMix.value = norm;
    el.outSpringMix.textContent = `${Math.round(norm * 100)}%`;
    updateAcousticGains();
  } else if (cc === 7) {
    el.masterGain.value = norm * 1.1;
    el.outMasterGain.textContent = `${Math.round(norm * 110)}%`;
    updateAcousticGains();
  }
}

async function initMIDI() {
  if (!navigator.requestMIDIAccess) {
    el.midiSelect.innerHTML = '<option value="">Web MIDI no disponible</option>';
    el.midiStatus.textContent = 'Web MIDI requiere Chrome / Edge / Opera';
    return;
  }
  try {
    state.midiAccess = await navigator.requestMIDIAccess();
    refreshMidiDevices();
    state.midiAccess.onstatechange = refreshMidiDevices;
  } catch (err) {
    el.midiSelect.innerHTML = '<option value="">MIDI sin permiso</option>';
    el.midiStatus.textContent = 'Permiso Web MIDI denegado';
  }
}

function refreshMidiDevices() {
  const inputs = Array.from(state.midiAccess.inputs.values());
  el.midiSelect.innerHTML = '';
  if (inputs.length === 0) {
    el.midiSelect.innerHTML = '<option value="">Sin controlador MIDI</option>';
    el.midiStatus.textContent = 'Conectá tu controlador MIDI (o usá el teclado Z–,)';
    return;
  }
  const allOpt = document.createElement('option');
  allOpt.value = 'ALL';
  allOpt.textContent = `Todos (${inputs.length})`;
  el.midiSelect.appendChild(allOpt);

  for (const inp of inputs) {
    const opt = document.createElement('option');
    opt.value = inp.id;
    opt.textContent = inp.name;
    el.midiSelect.appendChild(opt);
    inp.onmidimessage = onMidiMessage;
  }
  state.selectedMidiId = 'ALL';
  el.midiStatus.textContent = `MIDI listo: ${inputs[0].name}`;
}

async function onMidiMessage(ev) {
  if (state.selectedMidiId && state.selectedMidiId !== 'ALL' && ev.target.id !== state.selectedMidiId) {
    return;
  }
  const [status, d1, d2] = ev.data;
  const cmd = status & 0xf0;
  if (cmd === 0x90 && d2 > 0) {
    if (!state.audioOn) await togglePower(true);
    handleNoteOn(d1, d2);
  } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
    if (workletNode) workletNode.port.postMessage({ type: 'midiNoteOff', note: d1 });
  } else if (cmd === 0xb0) {
    handleMidiCC(d1, d2);
  }
}

// ==================== EXPORT ESP32-S3 HEADER (.h) ====================

function exportEsp32Header() {
  const { x, y } = getNormalizedPositions();
  const lines = [
    '// Mapa de 32 parlantes Mylar 36mm sobre núcleo Bonnell (11 x 22 aros)',
    `// Generado por Colchon-Matriz Simulador | Trama: ${state.pattern} | Orientacion: ${state.orientation}`,
    '// Hardware objetivo: ESP32-S3 + 4x 74HC595 + 4x ULN2803A + 32x R 15 Ohm (1W) + Fuente 5V 10A',
    '#pragma once',
    '#include <stdint.h>',
    '',
    'constexpr uint8_t NUM_SPEAKERS = 32;',
    `constexpr uint8_t BONNELL_COLS = ${BONNELL_COLS};`,
    `constexpr uint8_t BONNELL_ROWS = ${BONNELL_ROWS};`,
    '',
    'struct SpeakerNode {',
    '  uint8_t col;  // Aro X (0..10)',
    '  uint8_t row;  // Aro Y (0..21)',
    '  float xNorm;  // 0.0 .. 1.0',
    '  float yNorm;  // 0.0 .. 1.0',
    '};',
    '',
    'const SpeakerNode SPEAKERS[NUM_SPEAKERS] = {',
  ];

  for (let i = 0; i < NUM_SPK; i++) {
    const p = state.speakers[i] || { col: 0, row: 0 };
    lines.push(
      `  { ${String(p.col).padStart(2)}, ${String(p.row).padStart(2)}, ${x[i].toFixed(4)}f, ${y[i].toFixed(4)}f }, // CH ${String(i).padStart(2)} (Chip ${Math.floor(i / 8) + 1} OUT ${(i % 8) + 1})`
    );
  }
  lines.push('};', '');

  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'speakers_map.h';
  a.click();
  URL.revokeObjectURL(a.href);
}

// ==================== WIRE UP ALL UI EVENTS ====================

function bindEvents() {
  el.btnPower.addEventListener('click', () => togglePower());

  el.btnVertical.addEventListener('click', () => {
    state.orientation = 'vertical';
    el.btnVertical.classList.add('active');
    el.btnHorizontal.classList.remove('active');
    if (workletNode) workletNode.port.postMessage({ type: 'orientation', value: 'vertical' });
    syncPositionsToDSP();
    if (syncBus) syncBus.send('statePatch', { orientation: 'vertical' });
  });

  el.btnHorizontal.addEventListener('click', () => {
    state.orientation = 'horizontal';
    el.btnHorizontal.classList.add('active');
    el.btnVertical.classList.remove('active');
    if (workletNode) workletNode.port.postMessage({ type: 'orientation', value: 'horizontal' });
    syncPositionsToDSP();
    if (syncBus) syncBus.send('statePatch', { orientation: 'horizontal' });
  });

  el.btnExport.addEventListener('click', exportEsp32Header);

  // Pattern buttons
  document.querySelectorAll('[data-pattern]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-pattern]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.pattern = btn.dataset.pattern;
      state.speakers = generatePattern(state.pattern);
      el.spkCountBadge.textContent = `${state.speakers.length} / 32`;
      syncPositionsToDSP();
      if (syncBus) syncBus.send('statePatch', { pattern: state.pattern, speakers: state.speakers });
    });
  });

  el.btnEditPattern.addEventListener('click', () => {
    state.editMode = !state.editMode;
    el.btnEditPattern.classList.toggle('active', state.editMode);
    el.canvasHint.textContent = state.editMode
      ? 'Modo edición activo: hacé click sobre los aros del Bonnell para recolocar tus 32 parlantes.'
      : 'Arrastrá el punto celeste (tu cabeza/oído) sobre el colchón para mover la escucha espacial, o hacé click en cualquier parlante para dispararlo.';
  });

  // Mode tabs
  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.addEventListener('click', async () => {
      const m = tab.dataset.mode;
      state.mode = m;
      document.querySelectorAll('.mode-tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.mode-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${m}`));
      if (workletNode) workletNode.port.postMessage({ type: 'mode', value: m });
      if (syncBus) syncBus.send('statePatch', { mode: m });
    });
  });

  // Mode 1 sliders
  el.cloudDensity.addEventListener('input', () => {
    el.outCloudDensity.textContent = `${parseFloat(el.cloudDensity.value).toFixed(1)} pulsos/s`;
    pushAllParams();
  });
  el.cloudPulseMs.addEventListener('input', () => {
    el.outCloudPulseMs.textContent = `${parseFloat(el.cloudPulseMs.value).toFixed(2)} ms`;
    pushAllParams();
  });
  el.cloudMicroPitch.addEventListener('input', () => {
    el.outCloudMicroPitch.textContent = `${Math.round(parseFloat(el.cloudMicroPitch.value) * 100)}%`;
    pushAllParams();
  });
  el.cloudSpread.addEventListener('input', () => {
    el.outCloudSpread.textContent = `${Math.round(parseFloat(el.cloudSpread.value) * 100)}%`;
    pushAllParams();
  });

  // Mode 2 controls
  document.querySelectorAll('[data-submode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-submode]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.freqSubMode = btn.dataset.submode;
      pushAllParams();
    });
  });
  el.freqBase.addEventListener('input', () => {
    el.outFreqBase.textContent = freqToNoteLabel(parseFloat(el.freqBase.value));
    pushAllParams();
  });
  el.freqSpread.addEventListener('input', () => {
    el.outFreqSpread.textContent = `${Math.round(parseFloat(el.freqSpread.value) * 100)}%`;
    pushAllParams();
  });
  el.freqDuty.addEventListener('input', () => {
    el.outFreqDuty.textContent = `${Math.round(parseFloat(el.freqDuty.value) * 100)}%`;
    pushAllParams();
  });

  // Mode 3 controls
  document.querySelectorAll('[data-wavpreset]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('[data-wavpreset]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      if (!state.audioIn3D && !state.audioOn) await togglePower(true);
      loadTestWavPreset(btn.dataset.wavpreset);
      state.wavPlaying = true;
      el.btnWavPlay.textContent = 'Pausar';
      pushAllParams();
    });
  });

  document.querySelectorAll('[data-dacmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-dacmode]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.wavDacMode = btn.dataset.dacmode;
      pushAllParams();
    });
  });

  el.wavTemporalMs.addEventListener('input', () => {
    const ms = parseFloat(el.wavTemporalMs.value);
    el.outWavTemporalMs.textContent = ms < 1 ? '0 ms (sincronizado)' : `${Math.round(ms)} ms (ola 2D)`;
    pushAllParams();
  });

  el.btnWavPlay.addEventListener('click', () => {
    state.wavPlaying = !state.wavPlaying;
    el.btnWavPlay.textContent = state.wavPlaying ? 'Pausar' : 'Reproducir';
    pushAllParams();
  });

  el.wavDacRate.addEventListener('input', () => {
    el.outWavDacRate.textContent = `${(parseFloat(el.wavDacRate.value) / 1000).toFixed(1)} kHz`;
    pushAllParams();
  });

  el.wavDrive.addEventListener('input', () => {
    el.outWavDrive.textContent = `${parseFloat(el.wavDrive.value).toFixed(2)}×`;
    pushAllParams();
  });

  // Drag & drop custom WAV/MP3
  el.wavDropzone.addEventListener('click', () => el.wavFileInput.click());
  el.wavFileInput.addEventListener('change', (ev) => loadUserAudioFile(ev.target.files[0]));
  el.wavDropzone.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    el.wavDropzone.classList.add('dragover');
  });
  el.wavDropzone.addEventListener('dragleave', () => el.wavDropzone.classList.remove('dragover'));
  el.wavDropzone.addEventListener('drop', (ev) => {
    ev.preventDefault();
    el.wavDropzone.classList.remove('dragover');
    if (ev.dataTransfer.files[0]) loadUserAudioFile(ev.dataTransfer.files[0]);
  });

  // Acoustic controls
  el.listenerDist.addEventListener('input', () => setListenerDist(parseFloat(el.listenerDist.value)));
  el.btnNear.addEventListener('click', () => setListenerDist(0.05));
  el.btnFar.addEventListener('click', () => setListenerDist(1.50));

  el.mylarMix.addEventListener('input', () => {
    el.outMylarMix.textContent = `${Math.round(parseFloat(el.mylarMix.value) * 100)}%`;
    updateAcousticGains();
  });
  el.springMix.addEventListener('input', () => {
    el.outSpringMix.textContent = `${Math.round(parseFloat(el.springMix.value) * 100)}%`;
    updateAcousticGains();
  });
  el.masterGain.addEventListener('input', () => {
    el.outMasterGain.textContent = `${Math.round(parseFloat(el.masterGain.value) * 100)}%`;
    updateAcousticGains();
  });

  el.midiSelect.addEventListener('change', () => {
    state.selectedMidiId = el.midiSelect.value;
  });
}

// ==================== REAL-TIME 2D <-> 3D SYNC BUS ====================

function pushFullStateTo3D() {
  if (!syncBus) return;
  syncBus.send('statePatch', {
    orientation: state.orientation,
    pattern: state.pattern,
    speakers: state.speakers,
    mode: state.mode,
    params: getCurrentParamsObj(),
    acoustics: getCurrentAcousticsObj(),
  });
  if (state.lastCustomWav) {
    syncBus.send('wavTransfer', state.lastCustomWav);
  } else {
    const { buffer, sampleRate } = createTestWav(state.wavPreset);
    syncBus.send('wavTransfer', { buffer, sampleRate, name: `Preset: ${state.wavPreset}` });
  }
}

const syncBus = createSyncBus('2d', (msg) => {
  if (msg.type === 'hello' || msg.type === 'requestState') {
    pushFullStateTo3D();
    return;
  }

  if (msg.type === 'audioOwner') {
    if (msg.owner === '3d') {
      state.audioIn3D = true;
      // Mute local 2D output so there's zero double audio while keeping 2D live as sound console!
      togglePower(false, true);
    } else if (msg.owner === 'none') {
      state.audioIn3D = false;
      if (!state.audioOn) {
        el.audioDot.className = 'dot';
        el.audioStatus.textContent = 'Audio en silencio';
      }
    }
    return;
  }

  if (msg.type === 'telemetry3D' && state.audioIn3D) {
    if (msg.activity) state.activity = msg.activity;
    if (msg.activeCount !== undefined) state.activeCount = msg.activeCount;
    if (msg.peakActive !== undefined) state.peakActive = msg.peakActive;
    if (msg.scope) state.scope = msg.scope;
    updateTelemetryDOM();
    return;
  }

  if (msg.type === 'statePatch') {
    if (msg.orientation && msg.orientation !== state.orientation) {
      state.orientation = msg.orientation;
      el.btnVertical.classList.toggle('active', state.orientation === 'vertical');
      el.btnHorizontal.classList.toggle('active', state.orientation === 'horizontal');
      if (workletNode) workletNode.port.postMessage({ type: 'orientation', value: state.orientation });
      syncPositionsToDSP();
    }
    if (msg.speakers && Array.isArray(msg.speakers) && msg.speakers.length > 0) {
      state.pattern = msg.pattern || 'custom';
      state.speakers = msg.speakers.map((s) => ({
        col: Math.max(0, Math.min(BONNELL_COLS - 1, s.col)),
        row: Math.max(0, Math.min(BONNELL_ROWS - 1, s.row)),
      }));
      el.spkCountBadge.textContent = `${state.speakers.length} / 32`;
      document.querySelectorAll('[data-pattern]').forEach((b) => {
        b.classList.toggle('active', b.dataset.pattern === state.pattern);
      });
      syncPositionsToDSP();
    }
    if (msg.mode && msg.mode !== state.mode) {
      state.mode = msg.mode;
      document.querySelectorAll('.mode-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === state.mode));
      document.querySelectorAll('.mode-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${state.mode}`));
      if (workletNode) workletNode.port.postMessage({ type: 'mode', value: state.mode });
    }
    return;
  }

  if (msg.type === 'wavTransfer' && msg.buffer) {
    state.lastCustomWav = { buffer: msg.buffer, sampleRate: msg.sampleRate || 22050, name: msg.name || 'WAV 3D' };
    if (workletNode) {
      workletNode.port.postMessage({ type: 'wavData', buffer: msg.buffer, sampleRate: state.lastCustomWav.sampleRate });
    }
    el.wavDropzone.innerHTML = `Sincronizado desde 3D: <strong>${state.lastCustomWav.name}</strong>`;
  }
});

syncBus.onPeerChange((connected) => {
  if (!el.syncBadge2D) return;
  if (connected) {
    el.syncBadge2D.textContent = '🔗 Sync Galería 3D';
    el.syncBadge2D.style.color = '#34d399';
    el.syncBadge2D.style.borderColor = 'rgba(52, 211, 153, 0.6)';
  } else {
    el.syncBadge2D.textContent = 'Sin Galería 3D';
    el.syncBadge2D.style.color = 'var(--muted)';
    el.syncBadge2D.style.borderColor = 'var(--border)';
    if (state.audioIn3D) {
      state.audioIn3D = false;
      el.audioDot.className = 'dot';
      el.audioStatus.textContent = 'Audio en silencio';
    }
  }
});

// ==================== BOOT ====================
state.speakers = generatePattern(state.pattern);
el.spkCountBadge.textContent = `${state.speakers.length} / 32`;
buildTestKeyboard();
bindEvents();
initMIDI();
syncBus.announce();
requestAnimationFrame(drawMattress);
