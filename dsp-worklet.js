// 32-Speaker 1-Bit Spatial Pulse & Acoustic DAC Engine (AudioWorkletProcessor)
// Models 32 independent binary (0/1) speaker outputs with physical distance attenuation,
// speed-of-sound propagation micro-delays, and stereo panning.

const NUM_SPK = 32;
const MAX_DELAY_SAMPLES = 512; // ~10.6 ms at 48kHz (> 3.6 meters path difference)
const SPEED_OF_SOUND = 343.0;

class Mattress32Processor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Speaker physical coordinates in meters (0..0.85 width, 0..1.90 height)
    this.spkX = new Float32Array(NUM_SPK);
    this.spkY = new Float32Array(NUM_SPK);
    this.sortedByY = new Int32Array(NUM_SPK);
    for (let i = 0; i < NUM_SPK; i++) {
      this.spkX[i] = ((i % 4) + 0.5) / 4;
      this.spkY[i] = (Math.floor(i / 4) + 0.5) / 8;
      this.sortedByY[i] = i;
    }

    // Orientation: 'vertical' (0.85m W x 1.90m H) or 'horizontal' (1.90m W x 0.85m D)
    this.orientation = 'vertical';

    // Listener position (normalized X, Y in 0..1; Z = distance in meters 0.04..2.5)
    this.listenerX = 0.5;
    this.listenerY = 0.5;
    this.listenerDist = 1.4;
    this.soloSpeaker = -1; // -1 = all speakers, 0..31 = solo 1 speaker

    // Precomputed per-speaker acoustic weights & integer sample delays (L & R ears for binaural ITD!)
    this.gainL = new Float32Array(NUM_SPK);
    this.gainR = new Float32Array(NUM_SPK);
    this.delayL = new Int32Array(NUM_SPK);
    this.delayR = new Int32Array(NUM_SPK);

    // Optional true 3D binaural mode (used by gallery3d.js; 2D simulator keeps classic mode)
    this.use3D = false;
    this.spkWX = new Float32Array(NUM_SPK);
    this.spkWY = new Float32Array(NUM_SPK);
    this.spkWZ = new Float32Array(NUM_SPK);
    this.normX = 0; this.normY = 0; this.normZ = 1;
    this.camX = 0; this.camY = 1.5; this.camZ = 2.5;
    this.rightX = 1; this.rightY = 0; this.rightZ = 0;
    this.fwdX = 0; this.fwdY = 0; this.fwdZ = -1;

    // Per-speaker delay ring buffers for real physical arrival-time phase summation
    this.delayBufs = [];
    for (let i = 0; i < NUM_SPK; i++) {
      this.delayBufs.push(new Float32Array(MAX_DELAY_SAMPLES));
    }
    this.delayWriteIdx = 0;

    // Per-speaker binary state & DC-blocking / mechanical cone inertia filter
    this.spkState = new Uint8Array(NUM_SPK);
    this.spkDcPrevX = new Float32Array(NUM_SPK);
    this.spkDcPrevY = new Float32Array(NUM_SPK);
    this.spkActivity = new Float32Array(NUM_SPK); // Visual glow accumulator

    // Mode: 'cloud' | 'freq' | 'wav'
    this.mode = 'cloud';

    // --- Mode 1: Stochastic Pulse Cloud ---
    this.cloudDensity = 28.0;     // pulses/sec total across 32 speakers (0.5..400)
    this.cloudPulseMs = 0.9;      // single pulse width in ms (0.1..4.0)
    this.cloudMicroPitch = 0.35;  // 0 = pure single pulse, >0 = 2-3 cycle micro-burst pitch variation
    this.cloudSpread = 1.0;       // 0.1 = focused near listener, 1.0 = full matrix
    this.pulseSamplesLeft = new Int32Array(NUM_SPK);
    this.burstPhase = new Float32Array(NUM_SPK);
    this.burstInc = new Float32Array(NUM_SPK);
    this.burstActive = new Uint8Array(NUM_SPK);

    // --- Mode 2: Frequency / Pulsar 2D ---
    this.freqBase = 110.0;        // Hz (15..660)
    this.freqSubMode = 'chord2d'; // 'chord2d' | 'drone' | 'hocket' | 'wave2d'
    this.freqSpread = 0.6;        // 0..1
    this.freqDuty = 0.12;         // pulse width ratio (0.02..0.5)
    this.oscPhase = new Float32Array(NUM_SPK);
    this.hocketPhase = 0;
    this.hocketIdx = 0;
    this.waveTime = 0;

    // --- Mode 3: Acoustic WAV 5-bit DAC (C64 style) ---
    this.wavBuffer = null;        // Float32Array mono audio
    this.wavSampleRate = 22050;
    this.wavPlaying = true;
    this.wavLoop = true;
    this.wavPlayPos = 0;
    this.wavDacRate = 16000;      // Virtual ESP32 SPI refresh rate (4000..24000 Hz)
    this.wavDacMode = 'dither';   // 'thermometer' | 'dither' | 'sigma_delta' | 'spectrogram'
    this.wavDrive = 1.0;
    this.wavTemporalMs = 0.0;     // 0..140 ms spatial wave dispersion across mattress
    this.wavPlaybackSpeed = 1.0;
    this.dacPhase = 0;
    this.ditherRot = 0;
    this.sdError = 0;
    this.stripeSdErr = new Float32Array(8);
    this.bandSdErr = new Float32Array(4);
    // Unconditionally stable 1-pole complementary lowpass states for 4-band crossover (450Hz, 1250Hz, 2800Hz)
    this.lpState = new Float32Array(3);
    // Per-band delay ring buffers (4096 samples > 170ms @ 24kHz) for temporal wave dispersion
    this.bandDelayBufs = [
      new Float32Array(4096),
      new Float32Array(4096),
      new Float32Array(4096),
      new Float32Array(4096),
    ];
    this.bandDelayIdx = 0;
    this.currentActiveCount = 0;

    // --- MIDI overrides ---
    this.midiNoteFreq = 0;        // >0 overrides base freq in Mode 2 or speed in Mode 3
    this.midiActiveNotes = new Set();

    // Telemetry reporting (~30 fps)
    this.meterCounter = 0;
    this.meterInterval = Math.floor(sampleRate / 30);
    this.windowPeakActive = 0;
    this.windowSumActive = 0;
    this.scopeBuf = new Float32Array(128);
    this.scopeIdx = 0;

    // Simple PRNG (xorshift32) for deterministic, GC-free audio thread randomness
    this.rngState = 0x12345678;

    this.recomputeAcoustics();

    this.port.onmessage = (ev) => this.handleMessage(ev.data);
  }

  rand() {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return (this.rngState & 0x0fffffff) / 0x10000000;
  }

  handleMessage(msg) {
    switch (msg.type) {
      case 'positions': {
        for (let i = 0; i < NUM_SPK; i++) {
          this.spkX[i] = msg.x[i];
          this.spkY[i] = msg.y[i];
        }
        // Pre-sort indices bottom-to-top (Y descending in canvas = bottom first)
        const idxs = Array.from({ length: NUM_SPK }, (_, i) => i);
        idxs.sort((a, b) => this.spkY[b] - this.spkY[a]);
        for (let i = 0; i < NUM_SPK; i++) this.sortedByY[i] = idxs[i];
        this.recomputeAcoustics();
        break;
      }
      case 'orientation':
        this.orientation = msg.value;
        this.recomputeAcoustics();
        break;
      case 'listener':
        this.use3D = false;
        if (msg.x !== undefined) this.listenerX = msg.x;
        if (msg.y !== undefined) this.listenerY = msg.y;
        if (msg.dist !== undefined) this.listenerDist = msg.dist;
        if (msg.solo !== undefined) this.soloSpeaker = msg.solo;
        this.recomputeAcoustics();
        break;
      case 'speakers3D':
        this.use3D = true;
        for (let i = 0; i < NUM_SPK; i++) {
          this.spkWX[i] = msg.wx[i];
          this.spkWY[i] = msg.wy[i];
          this.spkWZ[i] = msg.wz[i];
        }
        this.normX = msg.nx; this.normY = msg.ny; this.normZ = msg.nz;
        this.recomputeAcoustics3D();
        break;
      case 'listener3D':
        this.use3D = true;
        this.camX = msg.cx; this.camY = msg.cy; this.camZ = msg.cz;
        this.rightX = msg.rx; this.rightY = msg.ry; this.rightZ = msg.rz;
        this.fwdX = msg.fx; this.fwdY = msg.fy; this.fwdZ = msg.fz;
        this.recomputeAcoustics3D();
        break;
      case 'mode':
        this.mode = msg.value;
        this.spkState.fill(0);
        this.pulseSamplesLeft.fill(0);
        this.burstActive.fill(0);
        break;
      case 'params': {
        const p = msg.params;
        if (p.cloudDensity !== undefined) this.cloudDensity = p.cloudDensity;
        if (p.cloudPulseMs !== undefined) this.cloudPulseMs = p.cloudPulseMs;
        if (p.cloudMicroPitch !== undefined) this.cloudMicroPitch = p.cloudMicroPitch;
        if (p.cloudSpread !== undefined) this.cloudSpread = p.cloudSpread;
        if (p.freqBase !== undefined) this.freqBase = p.freqBase;
        if (p.freqSubMode !== undefined) this.freqSubMode = p.freqSubMode;
        if (p.freqSpread !== undefined) this.freqSpread = p.freqSpread;
        if (p.freqDuty !== undefined) this.freqDuty = p.freqDuty;
        if (p.wavDacRate !== undefined) this.wavDacRate = p.wavDacRate;
        if (p.wavDacMode !== undefined) this.wavDacMode = p.wavDacMode;
        if (p.wavDrive !== undefined) this.wavDrive = p.wavDrive;
        if (p.wavTemporalMs !== undefined) this.wavTemporalMs = p.wavTemporalMs;
        if (p.wavPlaying !== undefined) this.wavPlaying = p.wavPlaying;
        if (p.wavLoop !== undefined) this.wavLoop = p.wavLoop;
        if (p.wavPlaybackSpeed !== undefined) this.wavPlaybackSpeed = p.wavPlaybackSpeed;
        break;
      }
      case 'wavData':
        this.wavBuffer = msg.buffer;
        this.wavSampleRate = msg.sampleRate || 22050;
        this.wavPlayPos = 0;
        this.wavPlaying = true;
        break;
      case 'triggerSpeaker': {
        const idx = msg.index;
        if (idx >= 0 && idx < NUM_SPK) {
          this.triggerCloudGrain(idx, msg.velocity || 1.0, msg.pitchRatio || 1.0);
        }
        break;
      }
      case 'midiNoteOn': {
        const note = msg.note;
        const vel = (msg.velocity || 100) / 127;
        const freq = 440 * Math.pow(2, (note - 69) / 12);
        this.midiActiveNotes.add(note);
        if (this.mode === 'cloud') {
          // Map MIDI note across the 32 speakers
          const idx = ((note - 36) % NUM_SPK + NUM_SPK) % NUM_SPK;
          const pitchRatio = Math.pow(2, ((note - 60) / 24));
          this.triggerCloudGrain(idx, vel, pitchRatio);
        } else if (this.mode === 'freq') {
          this.freqBase = Math.max(18, Math.min(880, freq));
        } else if (this.mode === 'wav') {
          this.wavPlaybackSpeed = Math.pow(2, (note - 60) / 12);
          this.wavPlayPos = 0;
          this.wavPlaying = true;
        }
        break;
      }
      case 'midiNoteOff':
        this.midiActiveNotes.delete(msg.note);
        break;
    }
  }

  recomputeAcoustics() {
    // Physical mattress dimensions (meters)
    const physW = this.orientation === 'vertical' ? 0.90 : 1.90;
    const physH = this.orientation === 'vertical' ? 1.90 : 0.90;
    const lx = this.listenerX * physW;
    const ly = this.listenerY * physH;
    const lz = Math.max(0.03, this.listenerDist);

    const dists = new Float32Array(NUM_SPK);
    let minD = 1e9;
    for (let i = 0; i < NUM_SPK; i++) {
      const sx = this.spkX[i] * physW;
      const sy = this.spkY[i] * physH;
      const dx = sx - lx;
      const dy = sy - ly;
      const d = Math.sqrt(dx * dx + dy * dy + lz * lz);
      dists[i] = d;
      if (d < minD) minD = d;
    }

    // Distance attenuation + normalization so overall perceived volume stays consistent
    // when moving from 0.05m (ear glued to 1 speaker) to 2.0m (full 32-speaker air sum)
    let rawGainSum = 0;
    const rawGains = new Float32Array(NUM_SPK);

    // Sharpness exponent increases slightly at ultra-close distance (ear proximity effect)
    const falloffExp = lz < 0.25 ? 1.65 : 1.05;

    for (let i = 0; i < NUM_SPK; i++) {
      if (this.soloSpeaker >= 0) {
        rawGains[i] = i === this.soloSpeaker ? 1.0 : 0.0;
      } else {
        rawGains[i] = 1.0 / Math.pow(dists[i] + 0.02, falloffExp);
      }
      rawGainSum += rawGains[i];
    }

    const norm = rawGainSum > 0 ? 1.0 / rawGainSum : 1.0 / NUM_SPK;

    for (let i = 0; i < NUM_SPK; i++) {
      const g = rawGains[i] * norm;
      const sx = this.spkX[i] * physW;
      // Stereo panning based on lateral offset relative to listening distance
      const pan = Math.max(-1, Math.min(1, (sx - lx) / (lz * 0.75 + 0.28)));
      const angle = (pan + 1) * 0.25 * Math.PI;
      this.gainL[i] = g * Math.cos(angle) * 1.414;
      this.gainR[i] = g * Math.sin(angle) * 1.414;

      // Speed-of-sound propagation delay relative to nearest speaker
      const deltaT = (dists[i] - minD) / SPEED_OF_SOUND;
      const delSamp = Math.round(deltaT * sampleRate);
      const clamped = Math.min(MAX_DELAY_SAMPLES - 2, Math.max(0, delSamp));
      this.delayL[i] = clamped;
      this.delayR[i] = clamped;
    }
  }

  recomputeAcoustics3D() {
    // True 3D Binaural Acoustics:
    // - Real Left/Right ear positions (18 cm interaural spacing) -> physical ITD!
    // - Real inverse-distance attenuation (NO volume-canceling normalization!)
    // - Head-shadow ILD + Front/Back speaker directivity (Mylar cone polar pattern)
    const earHalf = 0.09; // 9 cm each side of head center
    const eLx = this.camX - this.rightX * earHalf;
    const eLy = this.camY - this.rightY * earHalf;
    const eLz = this.camZ - this.rightZ * earHalf;
    const eRx = this.camX + this.rightX * earHalf;
    const eRy = this.camY + this.rightY * earHalf;
    const eRz = this.camZ + this.rightZ * earHalf;

    const dL = new Float32Array(NUM_SPK);
    const dR = new Float32Array(NUM_SPK);
    let minD = 1e9;

    for (let i = 0; i < NUM_SPK; i++) {
      const sx = this.spkWX[i];
      const sy = this.spkWY[i];
      const sz = this.spkWZ[i];
      const dl = Math.hypot(sx - eLx, sy - eLy, sz - eLz);
      const dr = Math.hypot(sx - eRx, sy - eRy, sz - eRz);
      dL[i] = dl;
      dR[i] = dr;
      if (dl < minD) minD = dl;
      if (dr < minD) minD = dr;
    }

    // Calibrated so at ~1.3 m sweet spot all 32 speakers sum cleanly near 0 dB,
    // getting dramatically louder & speaker-isolated at 0.15 m, and receding realistically at 3..6 m!
    const refScale = 1.0 / 16.5;

    for (let i = 0; i < NUM_SPK; i++) {
      const dx = this.spkWX[i] - this.camX;
      const dy = this.spkWY[i] - this.camY;
      const dz = this.spkWZ[i] - this.camZ;
      const d = Math.max(0.05, Math.hypot(dx, dy, dz));
      const invD = 1.0 / d;
      const dirX = dx * invD;
      const dirY = dy * invD;
      const dirZ = dz * invD;

      // Speaker polar directivity: vector from speaker to listener dotted with mattress speaker normal
      const cosFront = -(dirX * this.normX + dirY * this.normY + dirZ * this.normZ);
      // On-axis (+1) = 1.0, edge (0) = 0.62, directly behind (-1) = 0.36
      const directivity = 0.62 + 0.38 * cosFront - (cosFront < 0 ? 0.12 * (-cosFront) : 0);

      // True physical inverse-distance falloff (exponent 1.38 gives strong realistic gallery drop-off)
      const distGain = refScale * directivity / Math.pow(d + 0.16, 1.38);

      // Head-shadow ILD based on projection onto camera's Right ear axis (-1 = full left, +1 = full right)
      const side = Math.max(-1, Math.min(1, dirX * this.rightX + dirY * this.rightY + dirZ * this.rightZ));
      // Subtle front/back pinna attenuation when source is behind your head
      const facing = dirX * this.fwdX + dirY * this.fwdY + dirZ * this.fwdZ;
      const backHeadAtten = facing < 0 ? (1.0 + 0.22 * facing) : 1.0;

      // Smooth acoustic head-shadow curve (~11 dB shadow on far ear at 90 deg)
      const shadowL = (0.64 - 0.36 * side) * 1.45 * backHeadAtten;
      const shadowR = (0.64 + 0.36 * side) * 1.45 * backHeadAtten;

      this.gainL[i] = distGain * shadowL;
      this.gainR[i] = distGain * shadowR;

      // Real speed-of-sound propagation delay + real Interaural Time Difference (ITD!)
      const sL = Math.round(((dL[i] - minD) / SPEED_OF_SOUND) * sampleRate);
      const sR = Math.round(((dR[i] - minD) / SPEED_OF_SOUND) * sampleRate);
      this.delayL[i] = Math.min(MAX_DELAY_SAMPLES - 2, Math.max(0, sL));
      this.delayR[i] = Math.min(MAX_DELAY_SAMPLES - 2, Math.max(0, sR));
    }
  }

  triggerCloudGrain(idx, velocity = 1.0, pitchRatio = 1.0) {
    // Base pulse duration in samples
    const widthJitter = 1.0 + (this.rand() - 0.5) * this.cloudMicroPitch * 0.9;
    const ms = Math.max(0.08, (this.cloudPulseMs * widthJitter) / pitchRatio);
    const totalSamples = Math.max(2, Math.round((ms * 0.001) * sampleRate));

    if (this.cloudMicroPitch > 0.05 && this.rand() < this.cloudMicroPitch) {
      // Micro-burst: 2 to 3 rapid cycles giving subtle perceived micro-pitch
      const cycles = 2 + (this.rand() < 0.45 ? 1 : 0);
      const baseHz = (420 + this.rand() * 1650) * pitchRatio;
      const burstLen = Math.max(6, Math.round((cycles / baseHz) * sampleRate));
      this.pulseSamplesLeft[idx] = Math.min(burstLen, Math.round(0.012 * sampleRate));
      this.burstInc[idx] = baseHz / sampleRate;
      this.burstPhase[idx] = 0;
      this.burstActive[idx] = 1;
    } else {
      // Pure single DC impulse
      this.pulseSamplesLeft[idx] = totalSamples;
      this.burstActive[idx] = 0;
    }
    this.spkActivity[idx] = Math.min(1.0, this.spkActivity[idx] + 0.85 * velocity);
  }

  stepCloud() {
    // Poisson trigger probability per audio sample across the 32-speaker matrix
    const pTrigger = this.cloudDensity / sampleRate;
    if (this.rand() < pTrigger) {
      let chosen;
      if (this.cloudSpread >= 0.95) {
        chosen = Math.floor(this.rand() * NUM_SPK);
      } else {
        // Weighted selection closer to listenerX/listenerY
        const targetX = this.listenerX + (this.rand() - 0.5) * this.cloudSpread * 1.4;
        const targetY = this.listenerY + (this.rand() - 0.5) * this.cloudSpread * 1.4;
        let best = 0;
        let bestD = 1e9;
        for (let i = 0; i < NUM_SPK; i++) {
          const dx = this.spkX[i] - targetX;
          const dy = this.spkY[i] - targetY;
          const d = dx * dx + dy * dy + this.rand() * 0.02;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        chosen = best;
      }
      this.triggerCloudGrain(chosen);
    }

    let active = 0;
    for (let i = 0; i < NUM_SPK; i++) {
      if (this.pulseSamplesLeft[i] > 0) {
        this.pulseSamplesLeft[i]--;
        if (this.burstActive[i]) {
          this.burstPhase[i] += this.burstInc[i];
          if (this.burstPhase[i] >= 1.0) this.burstPhase[i] -= 1.0;
          this.spkState[i] = this.burstPhase[i] < 0.5 ? 1 : 0;
        } else {
          this.spkState[i] = 1;
        }
      } else {
        this.spkState[i] = 0;
      }
      active += this.spkState[i];
    }
    this.currentActiveCount = active;
  }

  stepFreq() {
    const dt = 1.0 / sampleRate;
    this.waveTime += dt;
    let active = 0;

    if (this.freqSubMode === 'hocket') {
      // Single combined pitch distributed sequentially across the 32 speakers!
      const combinedRate = Math.max(4, this.freqBase);
      this.hocketPhase += combinedRate * dt;
      if (this.hocketPhase >= 1.0) {
        this.hocketPhase -= 1.0;
        // Advance through spatially sorted speakers
        const step = 1 + Math.floor(this.freqSpread * 3);
        this.hocketIdx = (this.hocketIdx + step) % NUM_SPK;
        const spk = this.sortedByY[this.hocketIdx];
        const pulseSamples = Math.max(2, Math.round((this.freqDuty / combinedRate) * sampleRate));
        this.pulseSamplesLeft[spk] = Math.min(pulseSamples, Math.round(0.01 * sampleRate));
        this.spkActivity[spk] = 1.0;
      }
      for (let i = 0; i < NUM_SPK; i++) {
        if (this.pulseSamplesLeft[i] > 0) {
          this.pulseSamplesLeft[i]--;
          this.spkState[i] = 1;
          active++;
        } else {
          this.spkState[i] = 0;
        }
      }
      this.currentActiveCount = active;
      return;
    }

    // 32 independent pulse oscillators mapped in 2D
    // Musical intervals for 'chord2d' (just-intonation harmonic/pentatonic stack)
    const harmonicRatios = [1.0, 1.125, 1.25, 1.5, 1.667, 2.0, 2.25, 2.5, 3.0];

    for (let i = 0; i < NUM_SPK; i++) {
      // yNorm: 0 at bottom, 1 at top
      const yNorm = 1.0 - this.spkY[i];
      const xNorm = this.spkX[i];
      let f = this.freqBase;

      if (this.freqSubMode === 'chord2d') {
        const band = Math.min(
          harmonicRatios.length - 1,
          Math.floor(yNorm * harmonicRatios.length)
        );
        const ratio = 1.0 + (harmonicRatios[band] - 1.0) * this.freqSpread;
        // Subtle lateral detune for rich acoustic beating across X
        const detune = 1.0 + (xNorm - 0.5) * 0.018 * this.freqSpread;
        f = this.freqBase * ratio * detune;
      } else if (this.freqSubMode === 'drone') {
        // Dense Ligeti-like microtonal cluster across 2D
        const semis = (yNorm - 0.5) * 14.0 * this.freqSpread + (xNorm - 0.5) * 1.2 * this.freqSpread;
        f = this.freqBase * Math.pow(2, semis / 12);
      } else if (this.freqSubMode === 'wave2d') {
        // Traveling 2D modulation wave across the mattress surface
        const wave = Math.sin(this.waveTime * 2.8 - yNorm * 5.0 - xNorm * 3.0);
        f = this.freqBase * Math.pow(2, (wave * 7.0 * this.freqSpread) / 12);
      }

      this.oscPhase[i] += Math.max(1, f) * dt;
      if (this.oscPhase[i] >= 1.0) {
        this.oscPhase[i] -= Math.floor(this.oscPhase[i]);
      }

      const on = this.oscPhase[i] < this.freqDuty ? 1 : 0;
      this.spkState[i] = on;
      if (on) {
        active++;
        this.spkActivity[i] = Math.min(1.0, this.spkActivity[i] + 0.14);
      }
    }
    this.currentActiveCount = active;
  }

  sampleWavAt(pos) {
    const buf = this.wavBuffer;
    const len = buf.length;
    let p = pos % len;
    if (p < 0) p += len;
    const idx0 = Math.floor(p);
    const frac = p - idx0;
    const s0 = buf[idx0];
    const s1 = buf[(idx0 + 1) % len];
    return Math.max(-1.0, Math.min(1.0, (s0 + (s1 - s0) * frac) * this.wavDrive));
  }

  stepWavDac() {
    if (!this.wavBuffer || !this.wavPlaying) {
      this.spkState.fill(0);
      this.currentActiveCount = 0;
      return;
    }

    // Advance virtual ESP32 SPI update clock
    const dacInc = this.wavDacRate / sampleRate;
    this.dacPhase += dacInc;
    if (this.dacPhase < 1.0) {
      return; // Hold latched shift-register bits between SPI ticks (exact hardware behavior!)
    }
    this.dacPhase -= Math.floor(this.dacPhase);

    const len = this.wavBuffer.length;
    const pos = this.wavPlayPos;
    const sample = this.sampleWavAt(pos);

    // Advance playback pointer according to original sample rate
    const step = (this.wavSampleRate / this.wavDacRate) * this.wavPlaybackSpeed;
    this.wavPlayPos += step;
    if (this.wavPlayPos >= len) {
      if (this.wavLoop) {
        this.wavPlayPos %= len;
      } else {
        this.wavPlayPos = 0;
        this.wavPlaying = false;
      }
    }

    let active = 0;

    if (this.wavDacMode === 'spectrogram') {
      // Unconditionally stable complementary 4-band crossover (exact sum: b0 + b1 + b2 + b3 === sample)
      // Zero resonance or screech at any DAC rate (3.5 kHz .. 24 kHz)!
      const cutoffs = [450, 1250, 2800];
      const lp = this.lpState;
      for (let b = 0; b < 3; b++) {
        const a = 1.0 - Math.exp((-2.0 * Math.PI * cutoffs[b]) / this.wavDacRate);
        lp[b] += a * (sample - lp[b]);
      }
      const bands = [
        lp[0],            // Band 0 (bottom 8): < 450 Hz
        lp[1] - lp[0],    // Band 1: 450 - 1250 Hz
        lp[2] - lp[1],    // Band 2: 1250 - 2800 Hz
        sample - lp[2],   // Band 3 (top 8): > 2800 Hz
      ];

      // Balanced per-band gain (keeps highs smooth, zero harshness through Mylar 36mm)
      const bandGains = [1.35, 1.20, 1.15, 1.00];
      const wIdx = this.bandDelayIdx;
      for (let b = 0; b < 4; b++) {
        this.bandDelayBufs[b][wIdx] = Math.max(-1.0, Math.min(1.0, bands[b] * bandGains[b]));
      }
      this.bandDelayIdx = (wIdx + 1) & 4095;

      const maxDelayDacSamples = Math.min(3900, Math.round((this.wavTemporalMs * 0.001) * this.wavDacRate));

      for (let b = 0; b < 4; b++) {
        const dSamp = Math.round((b / 3) * maxDelayDacSamples);
        const rIdx = (wIdx - dSamp + 4096) & 4095;
        const bVal = this.bandDelayBufs[b][rIdx];
        const energy = Math.min(1.0, Math.abs(bVal) * 1.5);

        // Local thermometer (no periodic rotation!) + gentle TPDF-dithered error feedback
        // Eliminates the 2 kHz / 4 kHz cyclic whistle completely!
        const dither = energy > 0.008 ? (this.rand() - this.rand()) * 0.45 : 0.0;
        const target = (bVal + 1.0) * 0.5 * 8.0 + this.bandSdErr[b] * 0.55 + dither;
        const k = Math.max(0, Math.min(8, Math.round(target)));
        this.bandSdErr[b] = Math.max(-1.0, Math.min(1.0, target - k));

        const baseOff = b * 8;
        for (let j = 0; j < 8; j++) {
          const spkIdx = this.sortedByY[baseOff + j];
          const on = j < k ? 1 : 0;
          this.spkState[spkIdx] = on;
          if (on) active++;
          if (energy > 0.03) {
            this.spkActivity[spkIdx] = Math.min(1.0, Math.max(this.spkActivity[spkIdx], energy * 0.95));
          }
        }
      }
      this.currentActiveCount = active;
      return;
    }

    // Temporal Wave Dispersion (> 0.5ms): 8 spatial stripes (4 speakers each) rippling across the mattress!
    if (this.wavTemporalMs > 0.5) {
      const spreadSamples = (this.wavTemporalMs * 0.001) * this.wavSampleRate;
      for (let s = 0; s < 8; s++) {
        const tapPos = pos - (s / 7) * spreadSamples;
        const sVal = this.sampleWavAt(tapPos);
        const energy = Math.min(1.0, Math.abs(sVal) * 1.35);

        // Local thermometer within each 4-speaker stripe + leaky TPDF dither (ZERO 4 kHz rotation whistle!)
        const dither = energy > 0.008 ? (this.rand() - this.rand()) * 0.48 : 0.0;
        const target = (sVal + 1.0) * 0.5 * 4.0 + this.stripeSdErr[s] * 0.55 + dither;
        const k = Math.max(0, Math.min(4, Math.round(target)));
        this.stripeSdErr[s] = Math.max(-1.0, Math.min(1.0, target - k));

        const baseOff = s * 4;
        for (let j = 0; j < 4; j++) {
          const spkIdx = this.sortedByY[baseOff + j];
          const on = j < k ? 1 : 0;
          this.spkState[spkIdx] = on;
          if (on) active++;
          if (energy > 0.03) {
            this.spkActivity[spkIdx] = Math.min(1.0, Math.max(this.spkActivity[spkIdx], energy * 0.92));
          }
        }
      }
      this.currentActiveCount = active;
      return;
    }

    // Unified 32-speaker 5-bit Spatial DAC (0 ms dispersion = maximum mono air-sum fidelity)
    const norm01 = (sample + 1.0) * 0.5;
    const energy = Math.min(1.0, Math.abs(sample) * 1.25);

    if (this.wavDacMode === 'thermometer') {
      const k = Math.round(norm01 * NUM_SPK);
      for (let r = 0; r < NUM_SPK; r++) {
        const spkIdx = this.sortedByY[r];
        const on = r < k ? 1 : 0;
        this.spkState[spkIdx] = on;
        if (on) {
          active++;
          this.spkActivity[spkIdx] = Math.min(1.0, this.spkActivity[spkIdx] + 0.14);
        }
      }
    } else if (this.wavDacMode === 'dither') {
      const ditherNoise = (this.rand() - this.rand()) * 0.5;
      const k = Math.max(0, Math.min(NUM_SPK, Math.round(norm01 * NUM_SPK + ditherNoise)));
      this.spkState.fill(0);
      // Random rotation offset avoids any periodic idle tone while preserving holographic close-up clicks!
      const rot = Math.floor(this.rand() * NUM_SPK);
      for (let j = 0; j < k; j++) {
        const spkIdx = (rot + j * 7) % NUM_SPK;
        this.spkState[spkIdx] = 1;
        this.spkActivity[spkIdx] = Math.min(1.0, this.spkActivity[spkIdx] + 0.08 + energy * 0.10);
      }
      active = k;
    } else {
      this.spkState.fill(0);
      const rot = Math.floor(this.rand() * NUM_SPK);
      for (let j = 0; j < NUM_SPK; j++) {
        const spkIdx = (rot + j) % NUM_SPK;
        const v = norm01 + this.sdError;
        const bit = v >= 0.5 ? 1 : 0;
        this.sdError = v - bit;
        this.spkState[spkIdx] = bit;
        if (bit) {
          active++;
          this.spkActivity[spkIdx] = Math.min(1.0, this.spkActivity[spkIdx] + 0.08 + energy * 0.08);
        }
      }
    }

    this.currentActiveCount = active;
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const outL = out[0];
    const outR = out[1] || out[0];
    const frames = outL.length;

    // Gentle DC blocker coefficient per speaker (models physical speaker cone returning to rest)
    const dcAlpha = 0.9965;

    for (let f = 0; f < frames; f++) {
      if (this.mode === 'cloud') {
        this.stepCloud();
      } else if (this.mode === 'freq') {
        this.stepFreq();
      } else {
        this.stepWavDac();
      }

      let sumL = 0.0;
      let sumR = 0.0;
      const wIdx = this.delayWriteIdx;

      for (let i = 0; i < NUM_SPK; i++) {
        // Raw 1-bit voltage (0 or 1), DC-blocked to represent acoustic pressure impulse
        const x = this.spkState[i] ? 1.0 : 0.0;
        const y = x - this.spkDcPrevX[i] + dcAlpha * this.spkDcPrevY[i];
        this.spkDcPrevX[i] = x;
        this.spkDcPrevY[i] = y;

        // Write to per-speaker physical propagation delay buffer (separate L/R taps for real binaural ITD!)
        const buf = this.delayBufs[i];
        buf[wIdx] = y;
        const rIdxL = (wIdx - this.delayL[i] + MAX_DELAY_SAMPLES) & (MAX_DELAY_SAMPLES - 1);
        const rIdxR = (wIdx - this.delayR[i] + MAX_DELAY_SAMPLES) & (MAX_DELAY_SAMPLES - 1);

        sumL += buf[rIdxL] * this.gainL[i];
        sumR += buf[rIdxR] * this.gainR[i];
      }

      this.delayWriteIdx = (wIdx + 1) & (MAX_DELAY_SAMPLES - 1);

      // Scale comfortably for listening (cloud mode has sparse speakers so boost slightly)
      const modeGain = this.mode === 'cloud' ? 3.2 : (this.mode === 'freq' ? 1.15 : 1.75);
      const sL = Math.tanh(sumL * modeGain);
      const sR = Math.tanh(sumR * modeGain);
      outL[f] = sL;
      outR[f] = sR;

      // Subsample scope buffer
      if ((f & 1) === 0) {
        this.scopeBuf[this.scopeIdx] = (sL + sR) * 0.5;
        this.scopeIdx = (this.scopeIdx + 1) & 127;
      }

      // Visual glow decay & periodic UI telemetry
      if (this.currentActiveCount > this.windowPeakActive) {
        this.windowPeakActive = this.currentActiveCount;
      }
      this.windowSumActive += this.currentActiveCount;
      this.meterCounter++;
      if (this.meterCounter >= this.meterInterval) {
        const avgActive = this.windowSumActive / this.meterInterval;
        const peakAct = this.windowPeakActive;
        const reportedActive = this.mode === 'cloud'
          ? peakAct
          : Math.round(avgActive);
        this.meterCounter = 0;
        this.windowPeakActive = 0;
        this.windowSumActive = 0;
        const activityCopy = new Float32Array(NUM_SPK);
        for (let i = 0; i < NUM_SPK; i++) {
          activityCopy[i] = this.spkActivity[i];
          this.spkActivity[i] *= 0.62;
        }
        this.port.postMessage({
          type: 'telemetry',
          activity: activityCopy,
          activeCount: reportedActive,
          peakActive: peakAct,
          scope: this.scopeBuf.slice(),
        });
      }
    }

    return true;
  }
}

registerProcessor('mattress-32-processor', Mattress32Processor);
