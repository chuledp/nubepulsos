// Laboratorio Ultra Fácil: Reconstruir WAVs con Pulsos (1-Bit -> 32 Parlantes)
// Connects to WavPulseLabProcessor ('wav-pulse-lab-processor') in lab-worklet.js.

const SAMPLE_SR = 22050;

// ============================================================================
// 1. BUILT-IN WAV GENERATORS (so the user can test immediately without uploading)
// ============================================================================

function normalizeBuffer(buf, targetPeak = 0.92) {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  if (peak > 1e-5) {
    const g = targetPeak / peak;
    for (let i = 0; i < buf.length; i++) buf[i] *= g;
  }
  return buf;
}

// Clip 1: Spoken vowel formants ("Aaa - Eee - Ooo - Sss - Uuu")
// Great for hearing intelligibility in 1-bit, PWM hiss, and VIC DMA grit!
function generateVoiceClip() {
  const dur = 2.6;
  const len = Math.floor(SAMPLE_SR * dur);
  const out = new Float32Array(len);

  // [startSec, endSec, f1, f2, f3, pitchStart, pitchEnd, isFricative]
  const segs = [
    [0.05, 0.52, 730, 1090, 2440, 138, 152, false], // "AA"
    [0.56, 0.98, 530, 1840, 2480, 154, 140, false], // "EE"
    [1.02, 1.18, 0,   0,    0,    0,   0,   true],  // "SS" consonant
    [1.20, 1.72, 570, 840,  2410, 145, 118, false], // "OO"
    [1.78, 2.42, 300, 870,  2240, 132, 102, false], // "UU"
  ];

  // Simple 2-pole resonator state per formant
  const rY1 = [0, 0, 0];
  const rY2 = [0, 0, 0];
  let glottalPhase = 0;
  let hpLast = 0;
  let noiseSeed = 0x1234567;
  const rand = () => {
    noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0;
    return (noiseSeed / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_SR;
    let active = null;
    for (const s of segs) {
      if (t >= s[0] && t < s[1]) { active = s; break; }
    }
    if (!active) {
      // Gentle decay of resonators between syllables
      for (let k = 0; k < 3; k++) { rY1[k] *= 0.95; rY2[k] *= 0.95; }
      continue;
    }

    const u = (t - active[0]) / (active[1] - active[0]);
    const env = Math.sin(Math.min(1, u * 6) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - u) * 5) * Math.PI * 0.5);

    if (active[7]) {
      // Sibilant / fricative ("sss") high-passed noise
      const n = rand();
      const hp = n - hpLast * 0.88;
      hpLast = n;
      out[i] = hp * env * 0.52;
      continue;
    }

    const pitch = active[5] + (active[6] - active[5]) * u + Math.sin(2 * Math.PI * 5.4 * t) * 2.2;
    glottalPhase = (glottalPhase + pitch / SAMPLE_SR) % 1.0;
    // Glottal pulse wave (rich harmonics without harsh aliasing)
    const gPulse = (glottalPhase < 0.38)
      ? Math.sin((glottalPhase / 0.38) * Math.PI)
      : -0.22 * Math.exp(-(glottalPhase - 0.38) * 14);
    const exc = (gPulse + rand() * 0.03) * env;

    const freqs = [active[2], active[3], active[4]];
    const bws = [75, 105, 150];
    const gains = [1.0, 0.72, 0.35];
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const r = Math.exp(-Math.PI * bws[k] / SAMPLE_SR);
      const c1 = 2 * r * Math.cos(2 * Math.PI * freqs[k] / SAMPLE_SR);
      const c2 = -r * r;
      const y = (1 - r) * exc + c1 * rY1[k] + c2 * rY2[k];
      rY2[k] = rY1[k];
      rY1[k] = y;
      sum += y * gains[k];
    }
    out[i] = sum;
  }

  return normalizeBuffer(out, 0.92);
}

// Clip 2: Soft fading electric-piano arpeggio (low-amplitude tail exposes 5-bit vs 8-bit!)
function generateMelodyClip() {
  const dur = 3.2;
  const len = Math.floor(SAMPLE_SR * dur);
  const out = new Float32Array(len);
  const notes = [
    [0.04, 261.63, 1.35, 0.90], // C4
    [0.52, 329.63, 1.25, 0.72], // E4
    [1.00, 392.00, 1.35, 0.65], // G4
    [1.52, 493.88, 1.55, 0.85], // B4 -> long soft tail!
    [2.12, 329.63, 1.05, 0.42], // soft E4
  ];

  for (let i = 0; i < len; i++) {
    const t = i / SAMPLE_SR;
    let s = 0;
    for (const [start, freq, decay, amp] of notes) {
      if (t < start) continue;
      const dt = t - start;
      const att = Math.min(1, dt / 0.012);
      const env = att * Math.exp(-dt * (2.6 / decay));
      const w = 2 * Math.PI * freq * dt;
      // Warm Rhodes-like harmonic decay
      const tone = Math.sin(w)
        + 0.28 * Math.exp(-dt * 4.5) * Math.sin(2 * w)
        + 0.10 * Math.exp(-dt * 9.0) * Math.sin(3 * w);
      s += tone * env * amp;
    }
    out[i] = s;
  }

  return normalizeBuffer(out, 0.90);
}

// Clip 3: Punchy Drum Groove (Kick + Snare + Hi-Hats — great for Spectrogram & Wave Dispersion!)
function generateDrumsClip() {
  const dur = 2.4;
  const len = Math.floor(SAMPLE_SR * dur);
  const out = new Float32Array(len);

  let seed = 0x55aa3311;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  const stepSec = 0.15; // 100 BPM 16ths
  const kicks = [0, 3, 6, 8, 11];
  const snares = [4, 12];
  const hats = [0, 2, 4, 6, 8, 10, 12, 14, 15];

  // Add kicks
  for (const st of kicks) {
    const i0 = Math.floor(st * stepSec * SAMPLE_SR);
    const durN = Math.floor(0.28 * SAMPLE_SR);
    let ph = 0;
    for (let j = 0; j < durN && i0 + j < len; j++) {
      const dt = j / SAMPLE_SR;
      const f = 44 + 125 * Math.exp(-dt * 28);
      ph += (2 * Math.PI * f) / SAMPLE_SR;
      const env = Math.exp(-dt * 12.5);
      out[i0 + j] += Math.sin(ph) * env * 1.1;
    }
  }

  // Add snares
  for (const st of snares) {
    const i0 = Math.floor(st * stepSec * SAMPLE_SR);
    const durN = Math.floor(0.24 * SAMPLE_SR);
    let lp = 0;
    for (let j = 0; j < durN && i0 + j < len; j++) {
      const dt = j / SAMPLE_SR;
      const body = Math.sin(2 * Math.PI * (195 - 50 * dt) * dt) * Math.exp(-dt * 22);
      const n = rand();
      lp += 0.35 * (n - lp);
      const wire = (n - lp * 0.4) * Math.exp(-dt * 14);
      out[i0 + j] += (body * 0.65 + wire * 0.85);
    }
  }

  // Add hi-hats
  for (const st of hats) {
    const i0 = Math.floor(st * stepSec * SAMPLE_SR);
    const isOpen = st === 14;
    const durN = Math.floor((isOpen ? 0.18 : 0.055) * SAMPLE_SR);
    let prev = 0;
    for (let j = 0; j < durN && i0 + j < len; j++) {
      const dt = j / SAMPLE_SR;
      const n = rand();
      const hp = n - prev * 0.92;
      prev = n;
      const env = Math.exp(-dt * (isOpen ? 18 : 65));
      out[i0 + j] += hp * env * 0.45;
    }
  }

  return normalizeBuffer(out, 0.94);
}

const BUILTIN_CLIPS = {
  voice:  { label: 'Voz (Formantes)',       sr: SAMPLE_SR, gen: generateVoiceClip },
  melody: { label: 'Melodía Suave (Fade)',  sr: SAMPLE_SR, gen: generateMelodyClip },
  drums:  { label: 'Ritmo / Transitorios',  sr: SAMPLE_SR, gen: generateDrumsClip },
};

const clipCache = {};
function getBuiltinBuffer(key) {
  if (!clipCache[key]) {
    clipCache[key] = BUILTIN_CLIPS[key].gen();
  }
  return clipCache[key];
}

// ============================================================================
// 2. THE 8 WAV-BY-PULSES RECONSTRUCTION STATIONS
// ============================================================================

const STATIONS = [
  {
    id: 0,
    group: 'A',
    num: 'ESTACIÓN 01',
    name: '1-Bit Test-Bit Crudo',
    tag: '1 parlante · Comparador (>0 = 1)',
    analogy:
      'Es la forma más bruta posible de meter un WAV en 1 bit: si la onda está arriba del cero, el parlante pega un golpe al máximo (1); si está abajo, se apaga (0). ¡Se destruye el volumen, pero tu cerebro todavía reconoce la voz y el ritmo por los cruces por cero!',
    tryText:
      '<strong>Probá esto:</strong> Poné el clip <b>Voz</b>, alterná entre <b>A · WAV Original</b> y <b>B · Pulsos</b> arriba, y después mové el <b>Umbral</b>: si lo corrés del centro la voz se entrecorta porque el pulso pierde simetría.',
    abPresets: [
      { label: 'C64 Test-Bit 16 kHz', patch: { s0Rate: 16000, s0Threshold: 0.0 } },
      { label: 'Lo-Fi 5 kHz (Aliasing)', patch: { s0Rate: 5000, s0Threshold: 0.0 } },
      { label: 'Umbral corrido (+0.20)', patch: { s0Rate: 16000, s0Threshold: 0.20 } },
    ],
    sliders: [
      { key: 's0Rate', label: 'Velocidad de muestreo', min: 4000, max: 24000, step: 500, fmt: (v) => `${(v / 1000).toFixed(1)} kHz`, hint: 'Cuántas veces por segundo miramos si el WAV está arriba o abajo' },
      { key: 's0Threshold', label: 'Umbral de corte (0/1)', min: -0.4, max: 0.4, step: 0.02, fmt: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`, hint: '0.00 = centro exacto; correrlo gatea los sonidos suaves' },
    ],
    espDesc:
      'Con un solo bit de un pin GPIO (o 1 parlante del colchón), leer un WAV comprimido a 1 bit ocupa apenas 2 KB por segundo a 16 kHz. En la C64 esto era el famoso modo "test-bit digi".',
    espCode: `// 1 bit por muestra (8 muestras empaquetadas por byte en Flash)
uint8_t bit = (wavSample > threshold) ? 1 : 0;
uint32_t mask = bit ? 0x00000001UL : 0x00000000UL;
spiWrite32(mask); // 1 solo parlante reproduciendo el WAV en 1-bit`,
  },
  {
    id: 1,
    group: 'A',
    num: 'ESTACIÓN 02',
    name: 'PWM Digi (Ancho de Pulso)',
    tag: '1 parlante · Truco PWM de C64',
    analogy:
      'Como un interruptor de luz que prendés y apagás rapidísimo: si lo dejás prendido el 90% del tiempo suena fuerte arriba, si lo dejás el 50% queda en el medio. El cono del parlante no llega a seguir el parpadeo y promedia el ancho en una onda real.',
    tryText:
      '<strong>Probá esto:</strong> Bajá la <b>Portadora PWM</b> a <b>4 kHz</b> y vas a escuchar un pitido agudo (¡es la frecuencia del parpadeo!). Después subila a <b>18–22 kHz</b>: el pitido desaparece por encima de tu oído y queda el WAV limpio.',
    abPresets: [
      { label: 'C64 PWM 7.8 kHz (con pitido)', patch: { s1CarrierHz: 7800, s1Steps: 8 } },
      { label: 'PWM Ultrasónico 22 kHz', patch: { s1CarrierHz: 22000, s1Steps: 16 } },
      { label: 'Solo 3 escalones de ancho', patch: { s1CarrierHz: 14000, s1Steps: 3 } },
    ],
    sliders: [
      { key: 's1CarrierHz', label: 'Portadora PWM (parpadeo)', min: 3500, max: 24000, step: 250, fmt: (v) => `${(v / 1000).toFixed(2)} kHz`, hint: 'Si baja de 14 kHz escuchás el silbido de la portadora' },
      { key: 's1Steps', label: 'Escalones de ancho', min: 2, max: 16, step: 1, fmt: (v) => `${v} pasos`, hint: 'Cuántos anchos distintos entra a contar el reloj del chip' },
    ],
    espDesc:
      'Es exactamente el PWM Digi del documento de Jürgen Wothke (WebSID). En el ESP32-S3 podés hacer PWM a 64–128 kHz por hardware (LEDC o SPI rápido) sin que se escuche ningún pitido.',
    espCode: `// PWM Digi: el ancho del pulso '1' copia la altura del WAV
float duty = (wavSample + 1.0f) * 0.5f;         // 0.0 .. 1.0
int slotsOn = roundf(duty * PWM_STEPS);         // ej. 0..16
for (int s = 0; s < PWM_STEPS; s++) {
  digitalWrite(PIN_SPK, s < slotsOn ? HIGH : LOW);
}`,
  },
  {
    id: 2,
    group: 'A',
    num: 'ESTACIÓN 03',
    name: '1-Bit Sigma-Delta (PDM)',
    tag: '1 parlante · Memoria de error',
    analogy:
      'Es el truco mágico del audio 1-bit de alta fidelidad (SACD): cada vez que el parlante erra porque solo puede tirar 0 o 1, anota cuánto le faltó en una libretita y lo corrige en el pulso siguiente. Cambia la distorsión fea por un soplido suave de lluvia.',
    tryText:
      '<strong>Probá esto:</strong> Compará <b>Estación 01 (Test-Bit)</b> con esta <b>Estación 03 (Sigma-Delta)</b> usando el clip <b>Melodía Suave</b>: ¡ambas usan UN solo parlante de 1 bit, pero Sigma-Delta conserva la melodía y los fades!',
    abPresets: [
      { label: 'PDM 44 kHz (Limpio)', patch: { s2ClockHz: 44000, s2Dither: 0.25 } },
      { label: 'PDM 12 kHz (Lluvia Lo-Fi)', patch: { s2ClockHz: 12000, s2Dither: 0.30 } },
      { label: 'Sin Dither (Tonos parásitos)', patch: { s2ClockHz: 20000, s2Dither: 0.0 } },
    ],
    sliders: [
      { key: 's2ClockHz', label: 'Reloj de pulsos PDM', min: 6000, max: 48000, step: 1000, fmt: (v) => `${(v / 1000).toFixed(0)} kHz`, hint: 'Más rápido = empuja el soplido más arriba de tu oído' },
      { key: 's2Dither', label: 'Dither (polvo suavizante)', min: 0, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)}%`, hint: 'Rompe pitidos repetitivos en notas largas y silencios' },
    ],
    espDesc:
      'El modulador Sigma-Delta de 1er orden ocupa literalmente 4 líneas de C++ y no necesita multiplicaciones. Un solo ESP32-S3 puede correr Sigma-Delta a 1 MHz por I2S/SPI en 1 bit.',
    espCode: `// 1-Bit Sigma-Delta (4 líneas de C++, sin DAC!)
float target = wavSample + errorAcc;
int bit = (target >= 0.0f) ? 1 : 0;
errorAcc = target - (bit ? 1.0f : -1.0f); // guarda lo que faltó!`,
  },
  {
    id: 3,
    group: 'B',
    num: 'ESTACIÓN 04',
    name: 'DAC Espacial en el Aire ($D418 → 32)',
    tag: '1..32 parlantes iguales · 5 bits reales',
    analogy:
      'En lugar de exigirle todo a un parlante, repartís el WAV entre los 32 parlantes de 1 bit del colchón: si el WAV pide "volumen 20", prendés 20 parlantes a la vez y el aire suma sus 20 golpes como una sola onda de 5 bits.',
    tryText:
      '<strong>Probá esto:</strong> Tocá el botón <b>"Pegar la oreja a 1 solo parlante"</b>: ¡en modo Dithering un parlante aislado suena a lluvia de clicks, pero apenas te alejás (<b>Suma en el aire</b>) aparece el WAV nítido de 5 bits!',
    abPresets: [
      { label: '32 parlantes · Suma en el aire', patch: { s3Speakers: 32, s3Map: 'dither', s3SoloOne: false, s3Rate: 16000 } },
      { label: 'Pegar la oreja a 1 parlante (Clicks!)', patch: { s3Speakers: 32, s3Map: 'dither', s3SoloOne: true, s3Rate: 16000 } },
      { label: 'Solo 4 parlantes (2 bits)', patch: { s3Speakers: 4, s3Map: 'thermometer', s3SoloOne: false, s3Rate: 16000 } },
      { label: 'Termómetro 32 parlantes', patch: { s3Speakers: 32, s3Map: 'thermometer', s3SoloOne: false, s3Rate: 16000 } },
    ],
    sliders: [
      { key: 's3Speakers', label: 'Cantidad de parlantes activos', min: 1, max: 32, step: 1, fmt: (v) => `${v} parlantes`, hint: '16 = 4 bits (como C64 $D418) · 32 = 5 bits reales en el aire' },
      { key: 's3Rate', label: 'Frecuencia de actualización', min: 4000, max: 24000, step: 500, fmt: (v) => `${(v / 1000).toFixed(1)} kHz`, hint: 'Cuántas fotos de 32 bits manda el SPI por segundo' },
    ],
    espDesc:
      'Es la arquitectura base de tu colchón con 4× 74HCT595 + 4× ULN2803A y 32 resistencias iguales de 15 Ω: 32 bits por SPI a 16 kHz = 33 niveles reales de presión en el aire.',
    espCode: `// Dithering espacial: reparte k parlantes al azar para no quemar siempre los mismos
int k = clamp((int)roundf((wavSample * 0.5f + 0.5f) * 32.0f + tpdf), 0, 32);
uint32_t mask = 0;
int rot = esp_random() & 31;
for (int j = 0; j < k; j++) mask |= (1UL << ((rot + j * 7) & 31));
spiWrite32(mask);`,
  },
  {
    id: 4,
    group: 'B',
    num: 'ESTACIÓN 05',
    name: 'Híbrido Espacio × Tiempo (7–8 Bits)',
    tag: '32 parlantes + PWM rápido · Sin tocar hardware',
    analogy:
      'Combinás el truco de C64 con tu colchón: si el WAV pide "14,75 parlantes", dejás 14 prendidos fijos y hacés parpadear el parlante #15 el 75% del tiempo. Multiplicás 32 niveles en el espacio × 8 sub-pasos en el tiempo = ¡8 bits reales sin cambiar ni un cable!',
    tryText:
      '<strong>Probá esto:</strong> Elegí el clip <b>Melodía Suave (Fade)</b> (está puesto bajito a propósito para exponer los escalones) y saltá entre <b>1× (5 bits crudos)</b> y <b>8× (8 bits híbrido)</b>: ¡escuchá cómo desaparece la arena del fade!',
    abPresets: [
      { label: '1× · Solo 32 parlantes (5 bits)', patch: { s4PwmSteps: 1, s4Gain: 0.24 } },
      { label: '4× · Híbrido 64 kHz (7 bits)', patch: { s4PwmSteps: 4, s4Gain: 0.24 } },
      { label: '8× · Híbrido 128 kHz (8 bits)', patch: { s4PwmSteps: 8, s4Gain: 0.24 } },
    ],
    sliders: [
      { key: 's4PwmSteps', label: 'Sub-pasos PWM por muestra', min: 1, max: 8, step: 1, fmt: (v) => `${v}× (${32 * v} niveles)`, hint: '1× = 5 bits · 4× = 7 bits (64 kHz SPI) · 8× = 8 bits (128 kHz SPI)' },
      { key: 's4Gain', label: 'Nivel del WAV (para probar fades)', min: 0.12, max: 1.0, step: 0.04, fmt: (v) => `${Math.round(v * 100)}%`, hint: 'Bajarlo a 20–30% revela al instante la diferencia entre 5 y 8 bits' },
    ],
    espDesc:
      'El ESP32-S3 manda 32 bits por SPI a 20 MHz en apenas 1,6 µs. Si el timer corre a 128 kHz (cada 7,8 µs = 8 sub-pasos por cada muestra de 16 kHz), obtenés 256 niveles reales con tus 32 resistencias de 15 Ω intactas.',
    espCode: `// Timer DMA SPI a 128 kHz (8 sub-pasos por cada muestra WAV de 16 kHz)
int total = roundf((wavSample * 0.5f + 0.5f) * 256.0f);
int baseSpk = total >> 3;           // 0..31 parlantes fijos
int fracPwm = total & 7;            // 0..7 sub-pasos en el parlante extra!
for (int sub = 0; sub < 8; sub++) {
  int k = baseSpk + (sub < fracPwm ? 1 : 0);
  spiWrite32(maskForCount(k));
}`,
  },
  {
    id: 5,
    group: 'B',
    num: 'ESTACIÓN 06',
    name: 'Truco de Mahoney (8 Bits · 4 Resistencias)',
    tag: '28× 15Ω + 4× LSB ponderadas → LUT[256]',
    analogy:
      'Inspirado en el paper de Mahoney (2014) para C64: dejás 28 parlantes con su resistencia normal (15 Ω = pasos gruesos) y a los últimos 4 les ponés resistencias más grandes para que suenen a 1/2, 1/4, 1/8 y 1/16. Con una sola lectura de tabla LUT[256] tenés 8 bits sedosos a 44 kHz.',
    tryText:
      '<strong>Probá esto:</strong> Poné <b>Melodía Suave</b> y alterná entre <b>32 iguales (5 bits)</b> y <b>Mahoney (28 + 4 LSB = 8 bits)</b>. Mirá abajo a la derecha cómo los 4 parlantes dorados "rellenan" los huecos finos entre escalones.',
    abPresets: [
      { label: '32 iguales 15Ω (5 bits rústico)', patch: { s5Mode: 'uniform5', s5Gain: 0.22 } },
      { label: 'Mahoney 28+4 LSB (8 bits seda)', patch: { s5Mode: 'mahoney', s5Gain: 0.22 } },
      { label: 'Volumen fuerte (100%)', patch: { s5Mode: 'mahoney', s5Gain: 0.95 } },
    ],
    sliders: [
      { key: 's5Gain', label: 'Nivel del WAV (lupa de resolución)', min: 0.12, max: 1.0, step: 0.04, fmt: (v) => `${Math.round(v * 100)}%`, hint: 'En niveles bajos (~20%) los 4 parlantes LSB hacen toda la magia' },
    ],
    espDesc:
      'Costo extra: \$0 (solo cambiás 4 resistencias de 15 Ω por 39 Ω, 82 Ω, 180 Ω y 390 Ω en los últimos 4 canales del 74HCT595 #4). En RAM armás una tabla de 1 KB: LUT[256] → 1 escritura SPI a 44,1 kHz!',
    espCode: `// Paper Mahoney (2014) aplicado al colchón: 1 KB RAM, 0 cálculos en vivo!
// Canales 0..27: R = 15 Ω (peso 1) | Canales 28..31: 39, 82, 180, 390 Ω (1/2..1/16)
uint32_t LUT[256]; // pre-calibrada una sola vez en setup()

void IRAM_ATTR onAudioTick44k() {
  uint8_t s = wavBuffer[idx++];
  spiWrite32(LUT[s]); // 8 bits reales en UNA sola escritura SPI!
}`,
  },
  {
    id: 6,
    group: 'B',
    num: 'ESTACIÓN 07',
    name: 'Desarmar el WAV en el Colchón',
    tag: 'Espectrograma 4 Bandas + Ola + Glitch VIC',
    analogy:
      'En lugar de que todos los parlantes digan lo mismo, partís el WAV en 4 pisos del colchón (graves abajo, voz al medio, chasquidos arriba) y dejás que el sonido viaje como una ola por los resortes — e incluso podés activar los micro-cortes DMA del chip de video VIC de la C64.',
    tryText:
      '<strong>Probá esto:</strong> Poné <b>Ritmo / Transitorios</b> o <b>Voz</b>, subí la <b>Ola Temporal</b> a <b>50–80 ms</b> para sentir el sonido barriendo el colchón, y prendé <b>Glitch VIC (S.A.M. LIGHTS 1)</b> para oír los cortes rasposos de pantalla.',
    abPresets: [
      { label: 'Espectrograma 4 Bandas + Ola 35ms', patch: { s6SpecOn: true, s6WaveMs: 35, s6VicGlitch: false } },
      { label: 'Sin separar (Todo igual, 0ms)', patch: { s6SpecOn: false, s6WaveMs: 0, s6VicGlitch: false } },
      { label: 'Ola extrema 100 ms (Eco físico)', patch: { s6SpecOn: true, s6WaveMs: 100, s6VicGlitch: false } },
      { label: 'Glitch VIC C64 ON (LIGHTS 1)', patch: { s6SpecOn: true, s6WaveMs: 25, s6VicGlitch: true } },
    ],
    sliders: [
      { key: 's6WaveMs', label: 'Ola temporal por el colchón', min: 0, max: 120, step: 2, fmt: (v) => `${v} ms`, hint: 'Retardo progresivo de abajo hacia arriba entre las 4 zonas de parlantes' },
    ],
    espDesc:
      'Usa 3 filtros 1-polo ultra-livianos para dividir el WAV en 4 grupos de 8 parlantes cada uno. El modo VIC reproduce el bug real documentado en la pág. 34 del manual de S.A.M. (micro-huecos DMA de 2,8 ms cada 11,8 ms).',
    espCode: `// 4 bandas complementarias (1-polo, sin inestabilidad) -> 8 parlantes c/u
lp0 += a0 * (x - lp0);  lp1 += a1 * (x - lp1);  lp2 += a2 * (x - lp2);
float band[4] = { lp0, lp1 - lp0, lp2 - lp1, x - lp2 };
// Cada banda cuantiza a 8 parlantes en su zona del colchón (+ retardo de ola)`,
  },
  {
    id: 7,
    group: 'B',
    num: 'ESTACIÓN 08',
    name: 'Partitura de Pulsos (.c32 Pianola)',
    tag: 'Compilar WAV → Matriz 32×T para ESP32',
    analogy:
      'Como un rollo de pianola agujereado: compilás tu WAV en la compu a una matriz pura de 32 columnas de 0 y 1 (64 KB por segundo). El ESP32 ni siquiera piensa ni decodifica audio: solo lee los 4 bytes de cada renglón y dispara los 32 parlantes.',
    tryText:
      '<strong>Probá esto:</strong> Mirá correr la pianola de 32 filas en vivo, bajá la <b>Velocidad a 0.45×</b> o ponela en <b>Reversa</b> (escracheando los pulsos puros!), y apretá <b>Exportar .c32</b> para bajar el archivo binario real de tu WAV.',
    abPresets: [
      { label: 'Compilar: Mahoney 8-bit', patch: { s7Method: 'mahoney', s7Speed: 1.0, s7Reverse: false } },
      { label: 'Compilar: Dithering 5-bit', patch: { s7Method: 'dither5', s7Speed: 1.0, s7Reverse: false } },
      { label: 'Compilar: Sigma-Delta 32ch', patch: { s7Method: 'sigmadelta', s7Speed: 1.0, s7Reverse: false } },
      { label: 'Cámara lenta 0.5× Reversa', patch: { s7Method: 'mahoney', s7Speed: 0.5, s7Reverse: true } },
    ],
    sliders: [
      { key: 's7Speed', label: 'Velocidad de lectura del rollo', min: 0.35, max: 2.0, step: 0.05, fmt: (v) => `${v.toFixed(2)}×`, hint: 'Cambia la velocidad del timer que lee los renglones de 32 bits' },
    ],
    espDesc:
      'Un archivo .c32 a 16 kHz pesa exactamente 64 KB/s (1 minuto = 3,8 MB: entran horas en una microSD o varios clips directo en la Flash de 8–16 MB del ESP32-S3). Cero DSP en tiempo real, cero jitter.',
    espCode: `// Formato .c32: header 16 bytes + array puro de uint32_t (16 kHz = 64 KB/s)
// En el ESP32-S3 el timer solo hace una copia DMA de RAM/SD -> SPI:
uint32_t frame = c32Frames[playIdx++];
spiWrite32(frame); // 32 parlantes actualizados en 1,6 microsegundos!`,
  },
];

// ============================================================================
// 3. STATE & AUDIO ENGINE
// ============================================================================

const state = {
  audioReady: false,
  playing: false,
  wavPlaying: true,
  bypassOriginal: false,
  station: 0,
  sampleKey: 'voice',
  wavName: 'Voz (Formantes)',
  wavBuffer: getBuiltinBuffer('voice'),
  wavSR: SAMPLE_SR,
  params: {
    wavPlaying: true,
    s0Rate: 16000,
    s0Threshold: 0.0,
    s1CarrierHz: 10000,
    s1Steps: 8,
    s2ClockHz: 24000,
    s2Dither: 0.25,
    s3Speakers: 32,
    s3Rate: 16000,
    s3Map: 'dither',
    s3SoloOne: false,
    s4PwmSteps: 8,
    s4Gain: 0.28,
    s5Mode: 'mahoney',
    s5Gain: 0.25,
    s6SpecOn: true,
    s6WaveMs: 35,
    s6VicGlitch: false,
    s7Method: 'mahoney',
    s7Speed: 1.0,
    s7Reverse: false,
  },
  vis: {
    scopeOrig: new Float32Array(128),
    scopeOut: new Float32Array(128),
    pulseTrack: new Uint8Array(128),
    s3Mask: 0,
    s4Base: 16,
    s4Frac: 0.5,
    s5Coarse: 14,
    s5Fine: 8,
    s5Byte: 128,
    s6Bands: new Float32Array(4),
    s7Mask: 0,
  },
  // Scrolling piano-roll history for Station 8 (140 columns of 32-bit masks)
  pianoHistory: new Uint32Array(140),
  pianoWriteIdx: 0,
};

let audioCtx = null;
let workletNode = null;

async function ensureAudio() {
  if (!audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioCtx();
    await audioCtx.audioWorklet.addModule(`./lab-worklet.js?v=${Date.now()}`);
    workletNode = new AudioWorkletNode(audioCtx, 'wav-pulse-lab-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    workletNode.port.onmessage = (ev) => {
      if (ev.data.type === 'vis') {
        state.vis = ev.data;
        if (state.playing && state.wavPlaying) {
          state.pianoHistory[state.pianoWriteIdx] = ev.data.s7Mask >>> 0;
          state.pianoWriteIdx = (state.pianoWriteIdx + 1) % state.pianoHistory.length;
        }
      }
    };
    workletNode.connect(audioCtx.destination);
    state.audioReady = true;
    sendWavToWorklet();
    syncWorkletAll();
  }
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
}

function sendWavToWorklet() {
  if (!workletNode || !state.wavBuffer) return;
  workletNode.port.postMessage({
    type: 'wavData',
    buffer: state.wavBuffer,
    sampleRate: state.wavSR,
  });
}

function syncWorkletAll() {
  if (!workletNode) return;
  workletNode.port.postMessage({ type: 'station', value: state.station });
  workletNode.port.postMessage({ type: 'bypass', value: state.bypassOriginal });
  workletNode.port.postMessage({ type: 'params', params: state.params });
  workletNode.port.postMessage({ type: 'active', value: state.playing });
}

function postParams(patch) {
  Object.assign(state.params, patch);
  if (workletNode) {
    workletNode.port.postMessage({ type: 'params', params: patch });
  }
}

// ============================================================================
// 4. WAV LOADING (Built-in + User Drag & Drop / File Upload)
// ============================================================================

function updateWavStatusBadge() {
  const dur = state.wavBuffer ? (state.wavBuffer.length / state.wavSR) : 0;
  elWavStatus.textContent = `${state.wavName} · ${dur.toFixed(1)} s`;
  if (state.station === 7) updateExportMeta();
}

function loadBuiltinClip(key) {
  const meta = BUILTIN_CLIPS[key];
  if (!meta) return;
  state.sampleKey = key;
  state.wavName = meta.label;
  state.wavBuffer = getBuiltinBuffer(key);
  state.wavSR = meta.sr;

  document.querySelectorAll('.sample-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.sample === key);
  });
  updateWavStatusBadge();
  sendWavToWorklet();
}

async function loadUserAudioFile(file) {
  if (!file) return;
  try {
    elWavStatus.textContent = `Decodificando ${file.name}…`;
    const arrayBuf = await file.arrayBuffer();
    const decodeCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const decoded = await decodeCtx.decodeAudioData(arrayBuf.slice(0));
    const len = decoded.length;
    const chCount = decoded.numberOfChannels;
    const mono = new Float32Array(len);
    for (let c = 0; c < chCount; c++) {
      const ch = decoded.getChannelData(c);
      for (let i = 0; i < len; i++) mono[i] += ch[i] / chCount;
    }
    normalizeBuffer(mono, 0.94);

    // Trim silence only if huge (> 25s -> cap at 20s to keep browser + .c32 export snappy)
    const maxSamples = Math.floor(decoded.sampleRate * 20);
    state.wavBuffer = mono.length > maxSamples ? mono.subarray(0, maxSamples) : mono;
    state.wavSR = decoded.sampleRate;
    state.sampleKey = 'custom';
    state.wavName = file.name.length > 22 ? `${file.name.slice(0, 19)}…` : file.name;

    document.querySelectorAll('.sample-btn').forEach((b) => b.classList.remove('active'));
    updateWavStatusBadge();
    sendWavToWorklet();

    // Auto-start playback when user drops a file if audio context isn't running yet
    if (!state.playing) {
      await toggleAudioPlay(true);
    }
  } catch (err) {
    console.error('Error decoding user WAV:', err);
    elWavStatus.textContent = 'Error al leer audio (probá .wav / .mp3)';
  }
}

// ============================================================================
// 5. REAL .C32 BINARY & .H ESP32 COMPILER (Station 8)
// ============================================================================

function compileWavToC32(buffer, srcSR, method = 'mahoney', targetSR = 16000) {
  const durSec = buffer.length / srcSR;
  const numFrames = Math.max(1, Math.floor(durSec * targetSR));
  const frames = new Uint32Array(numFrames);

  let rng = 0x91a7c3d1;
  const rand = () => {
    rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5;
    rng = rng >>> 0;
    return (rng & 0x0fffffff) / 0x10000000;
  };
  let sdErr = 0;

  for (let n = 0; n < numFrames; n++) {
    const pos = (n / targetSR) * srcSR;
    const i0 = Math.min(buffer.length - 1, Math.floor(pos));
    const i1 = Math.min(buffer.length - 1, i0 + 1);
    const fr = pos - i0;
    const sample = buffer[i0] + (buffer[i1] - buffer[i0]) * fr;
    const norm = Math.max(0, Math.min(1, (sample + 1.0) * 0.5));

    let mask = 0;
    if (method === 'mahoney') {
      const totalW = 28.9375;
      const targetW = norm * totalW;
      const coarse = Math.min(28, Math.floor(targetW));
      const fine4 = Math.min(15, Math.round((targetW - coarse) * 16));
      for (let i = 0; i < coarse; i++) mask |= (1 << i);
      mask |= (fine4 << 28);
    } else if (method === 'sigmadelta') {
      const rot = Math.floor(rand() * 32);
      for (let j = 0; j < 32; j++) {
        const v = norm + sdErr;
        const bit = v >= 0.5 ? 1 : 0;
        sdErr = v - bit;
        if (bit) mask |= (1 << ((rot + j) & 31));
      }
    } else {
      // dither5
      const d = (rand() - rand()) * 0.5;
      const k = Math.max(0, Math.min(32, Math.round(norm * 32 + d)));
      const rot = Math.floor(rand() * 32);
      for (let j = 0; j < k; j++) mask |= (1 << ((rot + j * 7) & 31));
    }
    frames[n] = mask >>> 0;
  }
  return { frames, targetSR };
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFileBase(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'clip';
}

function exportC32Binary() {
  const method = state.params.s7Method;
  const { frames, targetSR } = compileWavToC32(state.wavBuffer, state.wavSR, method, 16000);
  const methodId = method === 'mahoney' ? 1 : (method === 'sigmadelta' ? 2 : 0);

  // 16-byte header: 'C32\x01' + uint32 SR + uint32 count + uint32 methodId
  const outBuf = new ArrayBuffer(16 + frames.byteLength);
  const view = new DataView(outBuf);
  view.setUint8(0, 0x43); // 'C'
  view.setUint8(1, 0x33); // '3'
  view.setUint8(2, 0x32); // '2'
  view.setUint8(3, 0x01); // version 1
  view.setUint32(4, targetSR, true);
  view.setUint32(8, frames.length, true);
  view.setUint32(12, methodId, true);
  new Uint32Array(outBuf, 16).set(frames);

  const fname = `colchon_${sanitizeFileBase(state.wavName)}_${method}.c32`;
  triggerDownload(new Blob([outBuf], { type: 'application/octet-stream' }), fname);
}

function exportEspHeader() {
  const method = state.params.s7Method;
  const { frames, targetSR } = compileWavToC32(state.wavBuffer, state.wavSR, method, 16000);
  // Cap embedded header at 1.5s (24,000 frames = 96 KB PROGMEM) so Arduino IDE stays fast
  const maxN = Math.min(frames.length, 24000);
  const lines = [
    `// Generado por Laboratorio de Pulsos — Colchón de 32 Parlantes (ESP32-S3)`,
    `// Fuente: ${state.wavName} | Método: ${method} | Rate: ${targetSR} Hz | Frames: ${maxN}`,
    `#pragma once`,
    `#include <stdint.h>`,
    ``,
    `const uint32_t C32_SAMPLE_RATE = ${targetSR};`,
    `const uint32_t C32_FRAME_COUNT = ${maxN};`,
    `const uint32_t C32_FRAMES[${maxN}] PROGMEM = {`,
  ];
  for (let i = 0; i < maxN; i += 8) {
    const chunk = [];
    for (let j = i; j < Math.min(maxN, i + 8); j++) {
      chunk.push(`0x${frames[j].toString(16).padStart(8, '0').toUpperCase()}UL`);
    }
    lines.push(`  ${chunk.join(', ')},`);
  }
  lines.push('};', '');

  const fname = `colchon_${sanitizeFileBase(state.wavName)}_${method}.h`;
  triggerDownload(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }), fname);
}

// ============================================================================
// 6. UI WIRING
// ============================================================================

const elListA = document.getElementById('listA');
const elListB = document.getElementById('listB');
const elBadge = document.getElementById('stBadge');
const elTitle = document.getElementById('stTitle');
const elAnalogy = document.getElementById('stAnalogy');
const elAbRow = document.getElementById('abRow');
const elSliders = document.getElementById('slidersWrap');
const elActionRow = document.getElementById('actionRow');
const elTryBox = document.getElementById('tryBox');
const elEspBox = document.getElementById('espBox');
const elEspDesc = document.getElementById('espDesc');
const elEspCode = document.getElementById('espCode');
const elCanvasBadge = document.getElementById('canvasBadge');
const elBtnListen = document.getElementById('btnListen');
const elBtnPlayPause = document.getElementById('btnPlayPause');
const elBtnBypassOrig = document.getElementById('btnBypassOrig');
const elBtnBypassPulse = document.getElementById('btnBypassPulse');
const elBtnUpload = document.getElementById('btnUploadWav');
const elFileInput = document.getElementById('wavFileInput');
const elWavStatus = document.getElementById('wavStatus');
const elDropOverlay = document.getElementById('dropOverlay');
const canvas = document.getElementById('labCanvas');
const ctx = canvas.getContext('2d');

function buildSidebar() {
  elListA.innerHTML = '';
  elListB.innerHTML = '';
  for (const st of STATIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `st-btn${st.id === state.station ? ' active' : ''}`;
    btn.dataset.id = String(st.id);
    btn.innerHTML = `
      <span class="st-num">${st.num}</span>
      <span class="st-name">${st.name}</span>
      <span class="st-tag">${st.tag}</span>
    `;
    btn.addEventListener('click', () => selectStation(st.id));
    (st.group === 'A' ? elListA : elListB).appendChild(btn);
  }
}

function updateExportMeta() {
  const elMeta = document.getElementById('exportMeta');
  if (!elMeta || !state.wavBuffer) return;
  const dur = state.wavBuffer.length / state.wavSR;
  const frames = Math.floor(dur * 16000);
  const kb = ((frames * 4 + 16) / 1024).toFixed(0);
  elMeta.textContent = `${frames.toLocaleString('es-AR')} frames @ 16 kHz · ~${kb} KB`;
}

function updateCanvasBadge() {
  if (state.bypassOriginal) {
    elCanvasBadge.textContent = 'MODO A · ESCUCHANDO WAV ORIGINAL SIN PULSOS';
    elCanvasBadge.classList.add('orig-mode');
  } else {
    elCanvasBadge.classList.remove('orig-mode');
    const st = STATIONS[state.station];
    elCanvasBadge.textContent = `MODO B · ${st.name.toUpperCase()}`;
  }
}

function renderStationUI() {
  const st = STATIONS[state.station];
  elBadge.textContent = `${st.group === 'A' ? 'BLOQUE A · 1 PARLANTE (1-BIT)' : 'BLOQUE B · 32 PARLANTES EN EL AIRE'} · ${st.num}`;
  elTitle.textContent = st.name;
  elAnalogy.textContent = st.analogy;
  elTryBox.innerHTML = st.tryText;
  elEspDesc.textContent = st.espDesc;
  elEspCode.textContent = st.espCode;
  elEspBox.open = false;

  document.querySelectorAll('.st-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.id) === state.station);
  });

  // Preset comparison chips
  elAbRow.innerHTML = '<span class="ab-label">Ajustes rápidos:</span>';
  st.abPresets.forEach((p) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = p.label;
    chip.addEventListener('click', () => {
      postParams(p.patch);
      // Automatically switch to B (Pulses) when user tests a technique preset
      if (state.bypassOriginal) setBypassOriginal(false);
      syncControlsFromState();
      elAbRow.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
    });
    elAbRow.appendChild(chip);
  });

  // Sliders
  elSliders.innerHTML = '';
  st.sliders.forEach((sl) => {
    const box = document.createElement('div');
    box.className = 'ctrl';
    const val = state.params[sl.key];
    box.innerHTML = `
      <div class="ctrl-top">
        <label for="sl_${sl.key}">${sl.label}</label>
        <output id="out_${sl.key}">${sl.fmt(val)}</output>
      </div>
      <input id="sl_${sl.key}" type="range" min="${sl.min}" max="${sl.max}" step="${sl.step}" value="${val}" />
      <span class="micro-hint">${sl.hint}</span>
    `;
    const input = box.querySelector('input');
    const output = box.querySelector('output');
    input.addEventListener('input', () => {
      const num = parseFloat(input.value);
      output.textContent = sl.fmt(num);
      postParams({ [sl.key]: num });
      if (state.bypassOriginal) setBypassOriginal(false);
    });
    elSliders.appendChild(box);
  });

  // Station 8 Export Bar (.c32 + .h)
  if (state.station === 7) {
    elActionRow.classList.add('visible');
    elActionRow.innerHTML = `
      <button id="btnExportC32" class="btn-export" type="button">⬇ Exportar matriz .c32 (Binario 16 kHz)</button>
      <button id="btnExportH" class="btn-export-alt" type="button">⬇ Exportar clip .h (C++ ESP32)</button>
      <span id="exportMeta" class="export-meta"></span>
    `;
    document.getElementById('btnExportC32').addEventListener('click', exportC32Binary);
    document.getElementById('btnExportH').addEventListener('click', exportEspHeader);
    updateExportMeta();
  } else {
    elActionRow.classList.remove('visible');
    elActionRow.innerHTML = '';
  }

  updateCanvasBadge();
}

function syncControlsFromState() {
  const st = STATIONS[state.station];
  st.sliders.forEach((sl) => {
    const inp = document.getElementById(`sl_${sl.key}`);
    const out = document.getElementById(`out_${sl.key}`);
    if (inp && out) {
      inp.value = state.params[sl.key];
      out.textContent = sl.fmt(state.params[sl.key]);
    }
  });
}

function selectStation(id) {
  state.station = id;
  if (workletNode) {
    workletNode.port.postMessage({ type: 'station', value: id });
  }
  renderStationUI();
}

function setBypassOriginal(isOrig) {
  state.bypassOriginal = isOrig;
  elBtnBypassOrig.classList.toggle('active-orig', isOrig);
  elBtnBypassPulse.classList.toggle('active-pulse', !isOrig);
  if (workletNode) {
    workletNode.port.postMessage({ type: 'bypass', value: isOrig });
  }
  updateCanvasBadge();
}

async function toggleAudioPlay(forceOn) {
  await ensureAudio();
  state.playing = typeof forceOn === 'boolean' ? forceOn : !state.playing;
  workletNode.port.postMessage({ type: 'active', value: state.playing });
  elBtnListen.classList.toggle('on', state.playing);
  elBtnListen.textContent = state.playing ? '■ SILENCIAR' : '▶ ESCUCHAR WAV';
}

elBtnListen.addEventListener('click', () => toggleAudioPlay());

elBtnPlayPause.addEventListener('click', async () => {
  if (!state.playing) {
    await toggleAudioPlay(true);
    state.wavPlaying = true;
  } else {
    state.wavPlaying = !state.wavPlaying;
  }
  postParams({ wavPlaying: state.wavPlaying });
  elBtnPlayPause.textContent = state.wavPlaying ? '❚❚ Pausar' : '▶ Seguir';
});

elBtnBypassOrig.addEventListener('click', () => setBypassOriginal(true));
elBtnBypassPulse.addEventListener('click', () => setBypassOriginal(false));

document.querySelectorAll('.sample-btn').forEach((btn) => {
  btn.addEventListener('click', () => loadBuiltinClip(btn.dataset.sample));
});

elBtnUpload.addEventListener('click', () => elFileInput.click());
elFileInput.addEventListener('change', (ev) => {
  const file = ev.target.files && ev.target.files[0];
  if (file) loadUserAudioFile(file);
  elFileInput.value = '';
});

// Full-page drag-and-drop WAV upload
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  elDropOverlay.classList.add('show');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) elDropOverlay.classList.remove('show');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  elDropOverlay.classList.remove('show');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) loadUserAudioFile(file);
});

// ============================================================================
// 7. SLOW-MOTION CANVAS VISUALIZERS (WAV Original vs Pulse Reconstruction)
// ============================================================================

function drawGridBg(w, h) {
  ctx.fillStyle = '#090d11';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 40; x < w; x += 50) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = 30; y < h; y += 40) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
}

// Helper: draw original WAV (dashed white) + reconstructed WAV (solid amber/green) inside a box
function drawWaveCompare(x0, y0, boxW, boxH, label, stepped = false) {
  const midY = y0 + boxH * 0.52;
  const amp = boxH * 0.40;
  const orig = state.vis.scopeOrig;
  const out = state.vis.scopeOut;
  const N = orig.length;

  // Box border & zero line
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x0, y0, boxW, boxH);
  ctx.beginPath();
  ctx.moveTo(x0, midY); ctx.lineTo(x0 + boxW, midY);
  ctx.stroke();

  // Original WAV (dashed subtle white)
  ctx.save();
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i < N; i++) {
    const x = x0 + (i / (N - 1)) * boxW;
    const y = midY - orig[i] * amp;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();

  // Reconstructed output (solid orange in Pulse mode, green in Original bypass mode)
  ctx.strokeStyle = state.bypassOriginal ? '#34d399' : '#f59e42';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (let i = 0; i < N; i++) {
    const x = x0 + (i / (N - 1)) * boxW;
    const y = midY - out[i] * amp;
    if (i === 0) {
      ctx.moveTo(x, y);
    } else if (stepped) {
      const prevY = midY - out[i - 1] * amp;
      ctx.lineTo(x, prevY);
      ctx.lineTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();

  // Legend
  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText(label, x0 + 10, y0 + 16);
  ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
  ctx.fillText('--- WAV Original', x0 + boxW - 220, y0 + 16);
  ctx.fillStyle = state.bypassOriginal ? '#34d399' : '#f59e42';
  ctx.fillText(state.bypassOriginal ? '━━ Bypass A' : '━━ Pulsos B', x0 + boxW - 100, y0 + 16);
}

// Station 0: 1-Bit Test-Bit Crudo
function drawStation0(w, h) {
  drawWaveCompare(16, 16, w - 32, 162, 'WAV ORIGINAL vs COMPARADOR 1-BIT', true);

  // Threshold horizontal red line on top box
  const midY = 16 + 162 * 0.52;
  const amp = 162 * 0.40;
  const thrY = midY - state.params.s0Threshold * amp;
  ctx.strokeStyle = '#fb7185';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(16, thrY); ctx.lineTo(w - 16, thrY);
  ctx.stroke();
  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#fb7185';
  ctx.fillText(`UMBRAL ${state.params.s0Threshold.toFixed(2)}`, 24, thrY - 5);

  // Bottom strip: pure 0/1 pulse blocks
  const py = 198, ph = 98;
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.strokeRect(16, py, w - 32, ph);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('PULSOS AL PARLANTE ÚNICO (SOLO 0 Ó 1)', 26, py + 17);

  const track = state.vis.pulseTrack;
  const bw = (w - 52) / track.length;
  for (let i = 0; i < track.length; i++) {
    const bit = track[i];
    ctx.fillStyle = bit ? '#4dd0e1' : '#1e293b';
    const barH = bit ? 52 : 10;
    ctx.fillRect(26 + i * bw, py + ph - 14 - barH, Math.max(2, bw - 1.5), barH);
  }
}

// Station 1: PWM Digi
function drawStation1(w, h) {
  drawWaveCompare(16, 16, w - 32, 152, 'WAV ORIGINAL vs PWM (1 PARLANTE)', false);

  const py = 184, ph = 114;
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.strokeRect(16, py, w - 32, ph);

  const steps = state.params.s1Steps;
  const sampleNow = state.vis.scopeOrig[state.vis.scopeOrig.length - 1] || 0;
  const norm = Math.max(0.02, Math.min(0.98, (sampleNow + 1) * 0.5));
  const filled = Math.round(norm * steps);

  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#4dd0e1';
  ctx.fillText(
    `CÁMARA LENTA · 1 CICLO PWM (${(state.params.s1CarrierHz / 1000).toFixed(1)} kHz) → ${filled}/${steps} RANURAS EN '1' (${Math.round((filled / steps) * 100)}%)`,
    26, py + 20
  );

  const bx = 26, bw = w - 52, by = py + 36, bh = 54;
  const slotW = bw / steps;
  for (let s = 0; s < steps; s++) {
    const on = s < filled;
    ctx.fillStyle = on ? '#f59e42' : '#161f29';
    ctx.fillRect(bx + s * slotW + 2, by, slotW - 4, bh);
    ctx.strokeStyle = on ? '#ffd29d' : '#2c3d4f';
    ctx.strokeRect(bx + s * slotW + 2, by, slotW - 4, bh);
  }
}

// Station 2: 1-Bit Sigma-Delta / PDM
function drawStation2(w, h) {
  drawWaveCompare(16, 16, w - 32, 156, 'WAV ORIGINAL vs SIGMA-DELTA 1-BIT (PDM)', false);

  const py = 188, ph = 110;
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.strokeRect(16, py, w - 32, ph);
  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#4dd0e1';
  ctx.fillText(`DENSIDAD DE PULSOS 1-BIT @ ${(state.params.s2ClockHz / 1000).toFixed(0)} kHz (MÁS JUNTOS = PICO ARRIBA · MÁS SEPARADOS = VALLE ABAJO)`, 26, py + 18);

  const track = state.vis.pulseTrack;
  const bw = (w - 52) / track.length;
  for (let i = 0; i < track.length; i++) {
    const bit = track[i];
    if (bit) {
      ctx.fillStyle = '#4dd0e1';
      ctx.fillRect(26 + i * bw, py + 30, Math.max(2, bw - 1.5), ph - 44);
    } else {
      ctx.fillStyle = '#1b242f';
      ctx.fillRect(26 + i * bw, py + ph - 20, Math.max(2, bw - 1.5), 6);
    }
  }
}

// Station 3: DAC Espacial en el Aire (1..32 speakers)
function drawStation3(w, h) {
  const splitX = Math.floor(w * 0.56);
  drawWaveCompare(16, 16, splitX - 24, h - 32, state.params.s3SoloOne ? 'OREJA EN 1 PARLANTE (SOLO CLICKS!)' : `SUMA EN EL AIRE (${state.params.s3Speakers} PARLANTES)`, true);

  // Right side: 32 speaker grid (4 cols x 8 rows)
  const gx = splitX + 4, gy = 16, gw = w - splitX - 20, gh = h - 32;
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.strokeRect(gx, gy, gw, gh);

  const mask = state.vis.s3Mask >>> 0;
  let activeCount = 0;
  for (let i = 0; i < 32; i++) if ((mask >>> i) & 1) activeCount++;

  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#f59e42';
  ctx.fillText(`COLCHÓN 32 PARLANTES · ${activeCount}/${state.params.s3Speakers} PRENDIDOS`, gx + 12, gy + 18);

  const cols = 8, rows = 4;
  const cellW = (gw - 28) / cols;
  const cellH = (gh - 48) / rows;
  for (let i = 0; i < 32; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = gx + 14 + (col + 0.5) * cellW;
    const cy = gy + 36 + (row + 0.5) * cellH;
    const enabled = i < state.params.s3Speakers;
    const on = enabled && (((mask >>> i) & 1) === 1);

    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(cellW, cellH) * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = !enabled ? '#10151b' : (on ? '#f59e42' : '#1b2632');
    ctx.fill();
    ctx.lineWidth = (state.params.s3SoloOne && i === 0) ? 2.5 : 1.2;
    ctx.strokeStyle = (state.params.s3SoloOne && i === 0) ? '#fb7185' : (on ? '#ffd8a8' : '#334155');
    ctx.stroke();

    if (state.params.s3SoloOne && i === 0) {
      ctx.fillStyle = '#fb7185';
      ctx.font = 'bold 9px ui-monospace, monospace';
      ctx.fillText('OREJA', cx - 15, cy - 18);
    }
  }
}

// Station 4: Híbrido Espacio x Tiempo (32 speakers + 1 PWM bridge)
function drawStation4(w, h) {
  drawWaveCompare(16, 16, w - 32, 152, `WAV vs HÍBRIDO 32×${state.params.s4PwmSteps} (${32 * state.params.s4PwmSteps} NIVELES)`, true);

  const py = 182, ph = 116;
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.strokeRect(16, py, w - 32, ph);

  const base = state.vis.s4Base || 0;
  const frac = state.vis.s4Frac || 0;
  const bits = state.params.s4PwmSteps === 1 ? '5 bits' : (state.params.s4PwmSteps <= 4 ? '7 bits' : '8 bits');

  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#4dd0e1';
  ctx.fillText(`ESPACIO: ${base} PARLANTES FIJOS (CIAN)  +  TIEMPO: PARLANTE #${base + 1} EN PWM AL ${Math.round(frac * 100)}% (DORADO)  →  ${bits}`, 26, py + 19);

  const bx = 26, bw = w - 52, by = py + 34, bh = 64;
  const barW = bw / 32;
  for (let i = 0; i < 32; i++) {
    const x = bx + i * barW + 2;
    const width = barW - 4;
    if (i < base) {
      ctx.fillStyle = '#4dd0e1';
      ctx.fillRect(x, by, width, bh);
    } else if (i === base && state.params.s4PwmSteps > 1) {
      ctx.fillStyle = '#18212b';
      ctx.fillRect(x, by, width, bh);
      const fillH = bh * frac;
      ctx.fillStyle = '#f59e42';
      ctx.fillRect(x, by + bh - fillH, width, fillH);
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, by, width, bh);
    } else {
      ctx.fillStyle = '#141c25';
      ctx.fillRect(x, by, width, bh);
    }
  }
}

// Station 5: Truco de Mahoney (28x 15Ω + 4x weighted LSBs -> LUT[256])
function drawStation5(w, h) {
  drawWaveCompare(16, 16, w - 32, 148, state.params.s5Mode === 'mahoney' ? 'MAHONEY 8-BIT (28×15Ω + 4×LSB → 256 NIVELES)' : '32 PARLANTES IGUALES 15Ω (5 BITS → 33 NIVELES)', true);

  const py = 178, ph = 120;
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.strokeRect(16, py, w - 32, ph);

  const coarse = state.vis.s5Coarse || 0;
  const fine = state.vis.s5Fine || 0;
  const byteVal = state.vis.s5Byte || 0;
  const isMahoney = state.params.s5Mode === 'mahoney';

  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = isMahoney ? '#f59e42' : '#94a3b8';
  ctx.fillText(
    isMahoney
      ? `LUT[0x${byteVal.toString(16).padStart(2, '0').toUpperCase()}]  →  ${coarse}/28 GRUESOS (15Ω)  +  4 BITS FINOS LSB: ${(fine >>> 0).toString(2).padStart(4, '0')}`
      : `MODO UNIFORME 5-BIT  →  ${coarse}/32 PARLANTES (TODOS 15Ω, SIN RESISTENCIAS FINAS)`,
    26, py + 19
  );

  // 28 coarse bars (left 75%)
  const bx = 26, by = py + 34, bh = 58;
  const coarseW = (w - 250) / 28;
  for (let i = 0; i < 28; i++) {
    const on = i < coarse;
    ctx.fillStyle = on ? '#4dd0e1' : '#161f29';
    ctx.fillRect(bx + i * coarseW + 1, by, coarseW - 3, bh);
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px ui-monospace, monospace';
  ctx.fillText('28 × 15 Ω (Peso 1 c/u)', bx, by + bh + 15);

  // 4 weighted Mahoney LSB bars (right 25%)
  const lsbX = w - 208;
  const lsbLabels = ['39Ω', '82Ω', '180Ω', '390Ω'];
  const lsbHeights = [bh * 0.85, bh * 0.65, bh * 0.45, bh * 0.28];
  const lsbBits = [8, 4, 2, 1];
  for (let b = 0; b < 4; b++) {
    const on = isMahoney && ((fine & lsbBits[b]) !== 0);
    const x = lsbX + b * 46;
    const hBar = lsbHeights[b];
    ctx.fillStyle = on ? '#f59e42' : '#18212b';
    ctx.fillRect(x, by + bh - hBar, 36, hBar);
    ctx.strokeStyle = isMahoney ? '#f59e42' : '#334155';
    ctx.strokeRect(x, by + bh - hBar, 36, hBar);
    ctx.fillStyle = on ? '#fde68a' : '#94a3b8';
    ctx.fillText(lsbLabels[b], x + 4, by + bh + 15);
  }
}

// Station 6: Desarmar WAV en el Colchón (4-Band Spectrogram + Wave + VIC Glitch)
function drawStation6(w, h) {
  const splitX = Math.floor(w * 0.48);

  // Left: 4 Horizontal Frequency Zones of the Mattress
  const zx = 16, zy = 16, zw = splitX - 24, zh = h - 32;
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.strokeRect(zx, zy, zw, zh);
  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#4dd0e1';
  ctx.fillText(state.params.s6SpecOn ? '4 PISOS DEL COLCHÓN (ESPECTROGRAMA)' : '4 FRANJAS (TODO EL ESPECTRO + OLA)', zx + 12, zy + 18);

  const bands = state.vis.s6Bands || [0, 0, 0, 0];
  // Draw from top (band 3 Highs) down to bottom (band 0 Lows)
  const zoneMeta = [
    { idx: 3, name: 'ARRIBA · Agudos (>2.8 kHz)', color: '#c084fc' },
    { idx: 2, name: 'MED-ALTO · Presencia (1.2–2.8k)', color: '#4dd0e1' },
    { idx: 1, name: 'MED-BAJO · Voz / Cuerpo (450–1.2k)', color: '#34d399' },
    { idx: 0, name: 'ABAJO · Graves (<450 Hz)', color: '#f59e42' },
  ];
  const rowH = (zh - 42) / 4;
  zoneMeta.forEach((z, r) => {
    const ry = zy + 30 + r * rowH;
    const delayMs = Math.round(((3 - r) / 3) * state.params.s6WaveMs);
    const energy = Math.min(1, (bands[z.idx] || 0) * 1.8);

    ctx.fillStyle = '#121922';
    ctx.fillRect(zx + 12, ry + 4, zw - 24, rowH - 10);
    ctx.fillStyle = z.color;
    ctx.globalAlpha = 0.28 + energy * 0.62;
    ctx.fillRect(zx + 12, ry + 4, (zw - 24) * Math.max(0.04, energy), rowH - 10);
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#edf2f7';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText(z.name, zx + 20, ry + 24);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`+${delayMs} ms · 8 spk`, zx + zw - 122, ry + 24);
  });

  // Right: Output waveform + VIC DMA badline gap markers
  const rx = splitX + 4, rw = w - splitX - 20;
  drawWaveCompare(rx, 16, rw, h - 32, state.params.s6VicGlitch ? 'SALIDA + CORTES DMA VIC C64 (LIGHTS 1)' : 'SALIDA ACÚSTICA COMBINADA', false);

  if (state.params.s6VicGlitch) {
    const track = state.vis.pulseTrack;
    const bw = rw / track.length;
    ctx.fillStyle = 'rgba(251, 113, 133, 0.22)';
    for (let i = 0; i < track.length; i++) {
      if (track[i] === 0) {
        ctx.fillRect(rx + i * bw, 36, Math.max(2, bw), h - 56);
      }
    }
    ctx.fillStyle = '#fb7185';
    ctx.font = 'bold 11px ui-monospace, monospace';
    ctx.fillText('FRANJAS ROJAS = HUECOS DMA DEL CHIP DE VIDEO VIC (2.8 ms)', rx + 12, h - 26);
  }
}

// Station 7: Partitura de Pulsos (.c32 32xT Scrolling Binary Piano Roll!)
function drawStation7(w, h) {
  const px = 16, py = 16, pw = w - 32, ph = 202;
  ctx.strokeStyle = 'rgba(148,163,184,0.22)';
  ctx.strokeRect(px, py, pw, ph);

  const method = state.params.s7Method;
  const cols = state.pianoHistory.length;
  const colW = (pw - 52) / cols;
  const rowH = (ph - 28) / 32;

  ctx.font = '11px ui-monospace, monospace';
  ctx.fillStyle = '#f59e42';
  ctx.fillText(
    `ROLLO BINARIO .C32 (32 PARLANTES × TIEMPO) · MÉTODO: ${method.toUpperCase()} · ${state.params.s7Speed.toFixed(2)}×${state.params.s7Reverse ? ' ◀ REVERSA' : ''}`,
    px + 10, py + 15
  );

  // Speaker row labels on left
  ctx.font = '9px ui-monospace, monospace';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('SPK 31', px + 6, py + 32);
  ctx.fillText('SPK 16', px + 6, py + 24 + 16 * rowH);
  ctx.fillText('SPK 00', px + 6, py + ph - 6);

  // Draw 140 time columns x 32 bits
  const startX = px + 46;
  const startY = py + 22;
  for (let c = 0; c < cols; c++) {
    const idx = (state.pianoWriteIdx + c) % cols;
    const mask = state.pianoHistory[idx] >>> 0;
    if (mask === 0) continue;
    const x = startX + c * colW;
    for (let bit = 0; bit < 32; bit++) {
      if ((mask >>> bit) & 1) {
        const isMahoneyLsb = method === 'mahoney' && bit >= 28;
        ctx.fillStyle = isMahoneyLsb ? '#f59e42' : '#4dd0e1';
        const y = startY + (31 - bit) * rowH;
        ctx.fillRect(x, y, Math.max(2, colW - 0.8), Math.max(2, rowH - 1.0));
      }
    }
  }

  // Playhead cursor on right edge
  ctx.strokeStyle = '#fb7185';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(startX + cols * colW - 1, startY);
  ctx.lineTo(startX + cols * colW - 1, startY + 32 * rowH);
  ctx.stroke();

  // Bottom mini waveform comparison
  drawWaveCompare(16, 226, w - 32, 74, 'ONDA RECONSTRUIDA DESDE EL ROLLO .C32', true);
}

function drawFrame() {
  const w = canvas.width;
  const h = canvas.height;
  drawGridBg(w, h);

  switch (state.station) {
    case 0: drawStation0(w, h); break;
    case 1: drawStation1(w, h); break;
    case 2: drawStation2(w, h); break;
    case 3: drawStation3(w, h); break;
    case 4: drawStation4(w, h); break;
    case 5: drawStation5(w, h); break;
    case 6: drawStation6(w, h); break;
    case 7: drawStation7(w, h); break;
  }

  if (!state.playing) {
    ctx.fillStyle = 'rgba(9, 13, 17, 0.55)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f59e42';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Apretá "▶ ESCUCHAR WAV" arriba (o soltá tu propio .WAV aquí)', w * 0.5, h * 0.5);
    ctx.textAlign = 'left';
  }

  requestAnimationFrame(drawFrame);
}

// ============================================================================
// 8. INIT
// ============================================================================

buildSidebar();
updateWavStatusBadge();
renderStationUI();
setBypassOriginal(false);
requestAnimationFrame(drawFrame);
