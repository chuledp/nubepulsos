// Laboratorio Ultra Fácil: Reconstrucción de WAVs con Pulsos (1-Bit -> 32 Parlantes)
// ALL 8 stations process the EXACT SAME loaded WAV buffer in real time using only 0/1 pulses!
// 0: 1-Bit Test-Bit Crudo (1 parlante, comparador / cruces por cero)
// 1: PWM Digi (1 parlante modulando ancho de pulso en el tiempo - C64 Wothke)
// 2: 1-Bit Sigma-Delta / PDM (1 parlante con retroalimentación de error)
// 3: DAC Espacial en el Aire ($D418 -> 1..32 parlantes iguales, Dithering vs Termómetro, 1 solo vs aire)
// 4: Híbrido Espacio x Tiempo (32 parlantes + PWM rápido -> 7-8 bits sin cambiar hardware)
// 5: Truco de Mahoney (28x 15Ω + 4x resistencias LSB ponderadas -> 8 bits reales LUT[256])
// 6: Desarmar el WAV en el Colchón (Espectrograma 4 Bandas + Ola Temporal + Glitch VIC DMA)
// 7: Partitura de Pulsos Pre-compilada (.c32 pianola 32xT con velocidad/reverse)

const NUM_SPK = 32;

class WavPulseLabProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.station = 0;
    this.active = false;
    this.bypassOriginal = false; // Instant A/B: true = pure original WAV, false = pulse reconstruction!
    this.rng = 0x91a7c3d1;

    // Shared WAV playback buffer
    this.wavBuf = null;
    this.wavSR = 22050;
    this.wavPos = 0;
    this.wavPlaying = true;
    this.wavLoop = true;

    // --- Station 0: 1-Bit Test-Bit Crudo (1 speaker) ---
    this.s0Rate = 16000;
    this.s0Threshold = 0.0;
    this.s0Phase = 0;
    this.s0HeldBit = 0;

    // --- Station 1: PWM Digi (1 speaker) ---
    this.s1CarrierHz = 10000; // 3500..24000 Hz
    this.s1Steps = 8;         // 2..16 width levels
    this.s1PwmPhase = 0;
    this.s1Duty = 0.5;

    // --- Station 2: 1-Bit Sigma-Delta / PDM (1 speaker) ---
    this.s2ClockHz = 24000;   // 6000..48000 Hz
    this.s2Dither = 0.25;
    this.s2Phase = 0;
    this.s2Err = 0;
    this.s2Bit = 0;

    // --- Station 3: DAC Espacial en el Aire (1..32 equal speakers) ---
    this.s3Speakers = 32;     // 1, 4, 8, 16, 32
    this.s3Rate = 16000;      // 4000..24000 Hz
    this.s3Map = 'dither';    // 'dither' | 'thermometer'
    this.s3SoloOne = false;   // true = ear glued to 1 speaker (hear raw clicks!), false = air sum!
    this.s3Phase = 0;
    this.s3Mask = 0;
    this.s3HeldOut = 0;

    // --- Station 4: Híbrido Espacio x Tiempo (32 speakers + fast PWM -> 7-8 bits) ---
    this.s4PwmSteps = 8;      // 1 (5-bit), 4 (7-bit), 8 (8-bit)
    this.s4Gain = 0.28;       // Low gain makes 5-bit vs 8-bit difference crystal clear!
    this.s4DacPhase = 0;
    this.s4PwmPhase = 0;
    this.s4HeldNorm = 0.5;
    this.s4LastBase = 16;
    this.s4LastFrac = 0;

    // --- Station 5: Mahoney 8-bit Weighted Resistors (28x 15Ω + 4x LSB -> LUT[256]) ---
    this.s5Mode = 'mahoney';  // 'uniform5' | 'mahoney'
    this.s5Gain = 0.25;       // Low gain reveals 5-bit grit vs silky Mahoney 8-bit!
    this.s5Phase = 0;
    this.s5HeldOut = 0;
    this.s5LastCoarse = 14;
    this.s5LastFine = 0;
    this.s5LastByte = 128;

    // --- Station 6: Desarmar WAV en el Colchón (Espectrograma 4 bandas + Ola + Glitch VIC) ---
    this.s6SpecOn = true;
    this.s6WaveMs = 35;       // 0..120 ms temporal dispersion
    this.s6VicGlitch = false; // C64 VIC DMA badline gaps!
    this.s6Phase = 0;
    this.s6VicCount = 0;
    this.s6Lp = new Float32Array(3);
    this.s6BandErr = new Float32Array(4);
    this.s6BandBufs = [
      new Float32Array(4096),
      new Float32Array(4096),
      new Float32Array(4096),
      new Float32Array(4096),
    ];
    this.s6BandIdx = 0;
    this.s6HeldOutL = 0;
    this.s6HeldOutR = 0;
    this.s6BandEnergy = new Float32Array(4);

    // --- Station 7: Partitura Pre-compilada (.c32 pianola 32xT) ---
    this.s7Method = 'mahoney'; // 'dither5' | 'mahoney' | 'spectrogram' | 'sigmadelta'
    this.s7Speed = 1.0;        // 0.35..2.0
    this.s7Reverse = false;
    this.s7Phase = 0;
    this.s7PlayIdx = 0;
    this.s7HeldOut = 0;
    this.s7LastMask = 0;
    this.s7SdErr = 0;

    // Visual telemetry buffers (~30 fps)
    this.scopeOrig = new Float32Array(128);
    this.scopeOut = new Float32Array(128);
    this.pulseTrack = new Uint8Array(128);
    this.scopeIdx = 0;
    this.meterCount = 0;
    this.meterInt = Math.floor(sampleRate / 30);

    // Gentle DC blocker on stereo out
    this.dcXL = 0; this.dcYL = 0;
    this.dcXR = 0; this.dcYR = 0;

    this.port.onmessage = (ev) => this.onMsg(ev.data);
  }

  rand() {
    let x = this.rng;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.rng = x >>> 0;
    return (this.rng & 0x0fffffff) / 0x10000000;
  }

  readWavAt(pos) {
    if (!this.wavBuf || this.wavBuf.length === 0) return 0;
    const len = this.wavBuf.length;
    let p = pos % len;
    if (p < 0) p += len;
    const i0 = Math.floor(p);
    const fr = p - i0;
    const s0 = this.wavBuf[i0];
    const s1 = this.wavBuf[(i0 + 1) % len];
    return s0 + (s1 - s0) * fr;
  }

  onMsg(m) {
    if (m.type === 'active') this.active = m.value;
    else if (m.type === 'station') this.station = m.value;
    else if (m.type === 'bypass') this.bypassOriginal = m.value;
    else if (m.type === 'wavData') {
      this.wavBuf = m.buffer;
      this.wavSR = m.sampleRate || 22050;
      this.wavPos = 0;
      this.wavPlaying = true;
    } else if (m.type === 'params') {
      Object.assign(this, m.params);
    }
  }

  process(inputs, outputs) {
    const outL = outputs[0][0];
    const outR = outputs[0][1] || outL;
    const frames = outL.length;

    if (!this.active || !this.wavBuf || !this.wavPlaying) {
      outL.fill(0);
      outR.fill(0);
      return true;
    }

    const dt = 1.0 / sampleRate;
    const len = this.wavBuf.length;

    for (let f = 0; f < frames; f++) {
      // Advance master WAV playback pointer
      const speed = this.station === 7 ? (this.s7Reverse ? -this.s7Speed : this.s7Speed) : 1.0;
      const orig = this.readWavAt(this.wavPos);
      this.wavPos += (this.wavSR / sampleRate) * speed;
      if (this.wavPos >= len) this.wavPos -= len;
      if (this.wavPos < 0) this.wavPos += len;

      let reconL = orig;
      let reconR = orig;
      let pulseBitVis = orig >= 0 ? 1 : 0;

      if (this.station === 0) {
        // 0: 1-Bit Test-Bit Crudo (1 parlante: > threshold = 1, <= threshold = 0)
        this.s0Phase += this.s0Rate * dt;
        if (this.s0Phase >= 1.0) {
          this.s0Phase -= Math.floor(this.s0Phase);
          this.s0HeldBit = orig > this.s0Threshold ? 1 : 0;
        }
        pulseBitVis = this.s0HeldBit;
        // Scale down slightly because full-swing square wave is loud!
        const sq = (this.s0HeldBit ? 1.0 : -1.0) * 0.42;
        reconL = reconR = sq;
      } else if (this.station === 1) {
        // 1: PWM Digi (1 parlante modulando ancho del pulso a s1CarrierHz)
        this.s1PwmPhase += this.s1CarrierHz * dt;
        if (this.s1PwmPhase >= 1.0) {
          this.s1PwmPhase -= Math.floor(this.s1PwmPhase);
          const norm = Math.max(0.02, Math.min(0.98, (orig + 1.0) * 0.5));
          // Quantize pulse width to s1Steps discrete slots (models finite CPU timer steps!)
          this.s1Duty = Math.round(norm * this.s1Steps) / this.s1Steps;
        }
        const bit = this.s1PwmPhase < this.s1Duty ? 1 : 0;
        pulseBitVis = bit;
        reconL = reconR = (bit ? 1.0 : -1.0) * 0.65;
      } else if (this.station === 2) {
        // 2: 1-Bit Sigma-Delta / PDM (1 parlante con acumulador de error!)
        this.s2Phase += this.s2ClockHz * dt;
        if (this.s2Phase >= 1.0) {
          this.s2Phase -= Math.floor(this.s2Phase);
          const dither = (this.rand() - this.rand()) * this.s2Dither * 0.35;
          const target = Math.max(-0.98, Math.min(0.98, orig)) + this.s2Err + dither;
          this.s2Bit = target >= 0.0 ? 1 : 0;
          const outVal = this.s2Bit ? 1.0 : -1.0;
          this.s2Err = Math.max(-1.5, Math.min(1.5, target - outVal));
        }
        pulseBitVis = this.s2Bit;
        reconL = reconR = (this.s2Bit ? 1.0 : -1.0) * 0.68;
      } else if (this.station === 3) {
        // 3: DAC Espacial en el Aire ($D418 -> 1..32 parlantes iguales)
        this.s3Phase += this.s3Rate * dt;
        if (this.s3Phase >= 1.0) {
          this.s3Phase -= Math.floor(this.s3Phase);
          const N = this.s3Speakers;
          const norm = Math.max(0, Math.min(1, (orig + 1.0) * 0.5));
          const d = this.s3Map === 'dither' ? (this.rand() - this.rand()) * 0.5 : 0;
          const k = Math.max(0, Math.min(N, Math.round(norm * N + d)));
          let mask = 0;
          if (this.s3Map === 'thermometer') {
            for (let i = 0; i < k; i++) mask |= (1 << i);
          } else {
            const rot = Math.floor(this.rand() * N);
            for (let j = 0; j < k; j++) mask |= (1 << ((rot + j * 7) % N));
          }
          this.s3Mask = mask >>> 0;
          if (this.s3SoloOne) {
            // Ear glued to speaker #0 ONLY! In dithering you hear raw clicks/static!
            const bit0 = (mask & 1) ? 1 : 0;
            this.s3HeldOut = (bit0 ? 1.0 : -1.0) * 0.45;
          } else {
            // Air sums all N speakers -> real log2(N) bit acoustic DAC!
            this.s3HeldOut = ((k / N) * 2.0 - 1.0) * 0.85;
          }
        }
        pulseBitVis = (this.s3Mask & 1) ? 1 : 0;
        reconL = reconR = this.s3HeldOut;
      } else if (this.station === 4) {
        // 4: Híbrido Espacio x Tiempo (32 parlantes + PWM rápido -> 7-8 bits!)
        const atten = Math.max(-1, Math.min(1, orig * this.s4Gain));
        this.s4DacPhase += 16000 * dt;
        if (this.s4DacPhase >= 1.0) {
          this.s4DacPhase -= Math.floor(this.s4DacPhase);
          this.s4HeldNorm = (atten + 1.0) * 0.5;
        }
        const totalLevels = NUM_SPK * this.s4PwmSteps;
        const scaled = this.s4HeldNorm * totalLevels;
        const baseSpk = Math.min(NUM_SPK - 1, Math.floor(scaled / this.s4PwmSteps));
        const remFrac = (scaled / this.s4PwmSteps) - baseSpk;
        this.s4LastBase = baseSpk;
        this.s4LastFrac = remFrac;

        this.s4PwmPhase = (this.s4PwmPhase + 16000 * this.s4PwmSteps * dt) % 1.0;
        const extra = this.s4PwmSteps > 1 ? (this.s4PwmPhase < remFrac ? 1 : 0) : (remFrac >= 0.5 ? 1 : 0);
        const activeK = Math.min(NUM_SPK, baseSpk + extra);
        pulseBitVis = extra;

        // Compensate listening gain so quantization steps at low s4Gain are super audible!
        const boost = Math.min(3.0, 0.8 / Math.max(0.16, this.s4Gain));
        const q = (activeK / NUM_SPK) * 2.0 - 1.0;
        reconL = reconR = Math.tanh(q * boost) * 0.82;
      } else if (this.station === 5) {
        // 5: Truco de Mahoney (28x 15Ω + 4x resistencias LSB: 39, 82, 180, 390 Ω -> 8-bit LUT[256]!)
        const atten = Math.max(-1, Math.min(1, orig * this.s5Gain));
        this.s5Phase += 22050 * dt;
        if (this.s5Phase >= 1.0) {
          this.s5Phase -= Math.floor(this.s5Phase);
          const norm = (atten + 1.0) * 0.5;
          this.s5LastByte = Math.round(norm * 255);
          if (this.s5Mode === 'uniform5') {
            // 32 identical 15Ω speakers = only 33 coarse steps!
            const k = Math.round(norm * 32);
            this.s5LastCoarse = Math.min(28, k);
            this.s5LastFine = 0;
            this.s5HeldOut = (k / 32) * 2.0 - 1.0;
          } else {
            // Mahoney 28 coarse + 4 weighted LSBs = 256 silky steps!
            const totalW = 28.9375; // 28 + 1/2 + 1/4 + 1/8 + 1/16
            const targetW = norm * totalW;
            const coarse = Math.min(28, Math.floor(targetW));
            const fine4 = Math.min(15, Math.round((targetW - coarse) * 16));
            this.s5LastCoarse = coarse;
            this.s5LastFine = fine4;
            this.s5HeldOut = ((coarse + fine4 / 16.0) / totalW) * 2.0 - 1.0;
          }
        }
        pulseBitVis = (this.s5LastFine & 1) ? 1 : 0;
        const boost = Math.min(3.2, 0.8 / Math.max(0.14, this.s5Gain));
        reconL = reconR = Math.tanh(this.s5HeldOut * boost) * 0.82;
      } else if (this.station === 6) {
        // 6: Desarmar WAV en el Colchón (Espectrograma 4 bandas + Ola Temporal + Glitch VIC DMA)
        this.s6Phase += 16000 * dt;
        if (this.s6Phase >= 1.0) {
          this.s6Phase -= Math.floor(this.s6Phase);
          // 1-pole complementary 4-band crossover (unconditionally stable, exact sum = orig)
          const cutoffs = [450, 1250, 2800];
          for (let b = 0; b < 3; b++) {
            const a = 1.0 - Math.exp((-2.0 * Math.PI * cutoffs[b]) / 16000);
            this.s6Lp[b] += a * (orig - this.s6Lp[b]);
          }
          const bands = [
            this.s6Lp[0],
            this.s6Lp[1] - this.s6Lp[0],
            this.s6Lp[2] - this.s6Lp[1],
            orig - this.s6Lp[2],
          ];
          const wIdx = this.s6BandIdx;
          for (let b = 0; b < 4; b++) {
            this.s6BandBufs[b][wIdx] = bands[b];
          }
          this.s6BandIdx = (wIdx + 1) & 4095;

          const maxD = Math.min(3900, Math.round((this.s6WaveMs * 0.001) * 16000));
          let sumL = 0, sumR = 0;
          if (this.s6SpecOn) {
            for (let b = 0; b < 4; b++) {
              const d = Math.round((b / 3) * maxD);
              const val = this.s6BandBufs[b][(wIdx - d + 4096) & 4095];
              this.s6BandEnergy[b] = this.s6BandEnergy[b] * 0.92 + Math.abs(val) * 0.25;
              // Quantize each band to its 8 speakers (with gentle TPDF dither)
              const tpdf = Math.abs(val) > 0.008 ? (this.rand() - this.rand()) * 0.45 : 0;
              const target = (val + 1) * 0.5 * 8 + this.s6BandErr[b] * 0.5 + tpdf;
              const k = Math.max(0, Math.min(8, Math.round(target)));
              this.s6BandErr[b] = Math.max(-1, Math.min(1, target - k));
              const qVal = (k / 8) * 2 - 1;
              // Slight stereo spread across the 4 vertical/spatial zones
              const pan = (b / 3) * 0.7 - 0.35;
              sumL += qVal * (0.55 - pan * 0.35);
              sumR += qVal * (0.55 + pan * 0.35);
            }
          } else {
            // Unified full-band with temporal wave across 4 stripes
            for (let b = 0; b < 4; b++) {
              const tapPos = this.wavPos - (b / 3) * ((this.s6WaveMs * 0.001) * this.wavSR);
              const val = this.readWavAt(tapPos);
              this.s6BandEnergy[b] = this.s6BandEnergy[b] * 0.92 + Math.abs(val) * 0.2;
              const k = Math.max(0, Math.min(8, Math.round((val + 1) * 0.5 * 8)));
              const qVal = (k / 8) * 2 - 1;
              const pan = (b / 3) * 0.8 - 0.4;
              sumL += qVal * 0.28 * (1 - pan * 0.4);
              sumR += qVal * 0.28 * (1 + pan * 0.4);
            }
          }
          this.s6HeldOutL = Math.tanh(sumL * 1.15);
          this.s6HeldOutR = Math.tanh(sumR * 1.15);
        }

        // Authentic C64 VIC-II badline DMA gaps when Glitch VIC is ON!
        this.s6VicCount++;
        const vicPeriod = Math.floor(sampleRate * 0.0118);
        const vicGap = Math.floor(sampleRate * 0.0028);
        const inGap = this.s6VicGlitch && ((this.s6VicCount % vicPeriod) < vicGap);
        pulseBitVis = inGap ? 0 : 1;
        reconL = inGap ? 0 : this.s6HeldOutL * 0.85;
        reconR = inGap ? 0 : this.s6HeldOutR * 0.85;
      } else {
        // 7: Partitura de Pulsos (.c32 pianola 32xT — plays back compiled 32-bit frames at 16 kHz!)
        this.s7Phase += 16000 * dt;
        if (this.s7Phase >= 1.0) {
          this.s7Phase -= Math.floor(this.s7Phase);
          const norm = Math.max(0, Math.min(1, (orig + 1.0) * 0.5));
          let mask = 0;
          if (this.s7Method === 'mahoney') {
            const totalW = 28.9375;
            const targetW = norm * totalW;
            const coarse = Math.min(28, Math.floor(targetW));
            const fine4 = Math.min(15, Math.round((targetW - coarse) * 16));
            for (let i = 0; i < coarse; i++) mask |= (1 << i);
            mask |= (fine4 << 28);
            this.s7HeldOut = ((coarse + fine4 / 16.0) / totalW) * 2.0 - 1.0;
          } else if (this.s7Method === 'sigmadelta') {
            let active = 0;
            const rot = Math.floor(this.rand() * 32);
            for (let j = 0; j < 32; j++) {
              const v = norm + this.s7SdErr;
              const bit = v >= 0.5 ? 1 : 0;
              this.s7SdErr = v - bit;
              if (bit) { active++; mask |= (1 << ((rot + j) & 31)); }
            }
            this.s7HeldOut = (active / 32) * 2.0 - 1.0;
          } else {
            // 5-bit spatial dithering
            const d = (this.rand() - this.rand()) * 0.5;
            const k = Math.max(0, Math.min(32, Math.round(norm * 32 + d)));
            const rot = Math.floor(this.rand() * 32);
            for (let j = 0; j < k; j++) mask |= (1 << ((rot + j * 7) & 31));
            this.s7HeldOut = (k / 32) * 2.0 - 1.0;
          }
          this.s7LastMask = mask >>> 0;
        }
        pulseBitVis = (this.s7LastMask & 1) ? 1 : 0;
        reconL = reconR = this.s7HeldOut * 0.85;
      }

      // Instant A/B: bypassOriginal plays the untouched WAV so user can compare!
      const rawL = this.bypassOriginal ? orig * 0.82 : reconL;
      const rawR = this.bypassOriginal ? orig * 0.82 : reconR;

      // Gentle DC blocker
      const yL = rawL - this.dcXL + 0.996 * this.dcYL;
      this.dcXL = rawL; this.dcYL = yL;
      const yR = rawR - this.dcXR + 0.996 * this.dcYR;
      this.dcXR = rawR; this.dcYR = yR;

      outL[f] = Math.tanh(yL);
      outR[f] = Math.tanh(yR);

      if ((f & 1) === 0) {
        this.scopeOrig[this.scopeIdx] = orig;
        this.scopeOut[this.scopeIdx] = this.bypassOriginal ? orig : (reconL + reconR) * 0.5;
        this.pulseTrack[this.scopeIdx] = pulseBitVis;
        this.scopeIdx = (this.scopeIdx + 1) & 127;
      }

      this.meterCount++;
      if (this.meterCount >= this.meterInt) {
        this.meterCount = 0;
        this.port.postMessage({
          type: 'vis',
          scopeOrig: this.scopeOrig.slice(),
          scopeOut: this.scopeOut.slice(),
          pulseTrack: this.pulseTrack.slice(),
          s3Mask: this.s3Mask,
          s4Base: this.s4LastBase,
          s4Frac: this.s4LastFrac,
          s5Coarse: this.s5LastCoarse,
          s5Fine: this.s5LastFine,
          s5Byte: this.s5LastByte,
          s6Bands: this.s6BandEnergy.slice(),
          s7Mask: this.s7LastMask,
        });
      }
    }
    return true;
  }
}

registerProcessor('wav-pulse-lab-processor', WavPulseLabProcessor);
