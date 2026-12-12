# Colchón-Matriz de 32 Parlantes (1-Bit) · Simulador, Galería 3D y Laboratorio de Pulsos

Escultura sonora espacial construida sobre el **esqueleto metálico desnudo de un colchón de resortes Bonnell** (`11 × 22` resortes, `0,90 × 1,88 m`) con **32 parlantes Mylar de 36 mm (`8 Ω · 0,5 W`)** disparados únicamente con **pulsos digitales `0/1`**, sin DACs ni preamplificadores analógicos.

La pieza explora la **cuantización moviéndose en el espacio**: cada parlante es un escalón físico de 1 bit, y el aire de la sala (junto con la posición del oyente) actúa como el filtro y conversor que funde nubes granulares de pulsos, ondas viajeras o reconstrucciones lo-fi de WAVs.

<p align="center">
  <img src="docs/images/colchon_vertical_36mm_mylar.jpg" alt="Colchón vertical con 32 parlantes Mylar 36mm" width="46%" />
  <img src="docs/images/colchon_horizontal_cielo.jpg" alt="Colchón horizontal colgado a 2,30m" width="46%" />
</p>

---

## Qué incluye este repositorio

### 1. Tres aplicaciones web interactivas (Web Audio API + AudioWorklet + Three.js)

| App | Archivo | Qué hace |
| :--- | :--- | :--- |
| **Editor 2D & Simulador DSP** | [`index.html`](index.html) | Mapa interactivo `11 × 22` resortes, trama *Grilla Orgánica* editable, 3 modos (Nube de Pulsos, Frecuencia/Pulsar 2D, WAV DAC C64 con Espectrograma 4 Bandas y Ola Temporal), Web MIDI y exportador `speakers_map.h` para ESP32. |
| **Galería 3D Brutalista (Three.js)** | [`gallery3d.html`](gallery3d.html) | Recorrido 3D en tiempo real (Órbita + caminar `WASD`), colgado **Vertical** u **Horizontal a 2,30 m**, parlantes `36 mm` / `50 mm`, luz ambiente regulable, audio 3D binaural (ITD/ILD + reverb de hormigón) y **sincronización en vivo 2D ↔ 3D** vía `sync-bus.js`. |
| **Laboratorio de Sampleo con Pulsos** | [`lab-pulsos.html`](lab-pulsos.html) | 8 estaciones didácticas que reconstruyen cualquier `.WAV`/`.MP3` usando solo `0/1` (Test-Bit 1-Bit, PWM Digi C64, Sigma-Delta PDM, DAC Espacial `$D418 → 32`, Híbrido Espacio×Tiempo 7–8 bits, Mahoney 4 resistencias, Espectrograma + Glitch VIC S.A.M., y Pianola `.c32` con **exportación binaria `.c32` y `.h`**). |

<p align="center">
  <img src="docs/images/galeria-3d/01_3d_vertical_encuadre_foto.png" alt="Galería 3D Three.js — Vertical" width="48%" />
  <img src="docs/images/galeria-3d/05_3d_horizontal_230m_desde_abajo.png" alt="Galería 3D Three.js — Horizontal 2,30m desde abajo" width="48%" />
</p>

<p align="center">
  <img src="docs/images/interfaz-2d/01_2d_modo1_nube_pulsos.png" alt="Interfaz de Sonido 2D — Nube de Pulsos" width="48%" />
  <img src="docs/images/lab-pulsos/04_lab_estacion08_pianola_c32.png" alt="Laboratorio de Pulsos — Pianola .c32" width="48%" />
</p>

> 🖼️ **[Ver Galería Visual Completa (`docs/GALERIA.md`)](docs/GALERIA.md)** — **39 imágenes + 3 diagramas SVG** (todos los ángulos 3D, los 3 modos de la interfaz 2D, las estaciones del Lab de Pulsos, los 14 renders del colchón y los 13 estudios conceptuales previos).

### 2. Documentación técnica y planos (`docs/`)
- **[Galería Visual Completa (`docs/GALERIA.md`)](docs/GALERIA.md):** catálogo completo con todas las imágenes del dispositivo, ángulos de cámara 3D, interfaces 2D/Lab y evolución conceptual.
- **[Plan Maestro de Construcción (`docs/plan_construccion_colchon_32.md`)](docs/plan_construccion_colchon_32.md):** arquitectura completa, mapa de pines ESP32-S3, BOM en Argentina, cálculo térmico y 6 fases paso a paso (de 1 parlante en protoboard hasta los 32 en sala).
- **Diagramas vectoriales:**
  - [`docs/circuito_8_parlantes.svg`](docs/circuito_8_parlantes.svg) — Módulo base de 8 parlantes (`74HC595` + `ULN2803A`).
  - [`docs/comparacion_36mm_vs_50mm.svg`](docs/comparacion_36mm_vs_50mm.svg) — Escala real de parlantes Mylar `36 mm` vs `50 mm` sobre aros Bonnell.
  - [`docs/concept_colchon_resortes.svg`](docs/concept_colchon_resortes.svg) — Estructura del colchón y anclajes duales.
- **Renders de referencia (`docs/images/`):** vista vertical 36 mm, horizontal cielo, detalle macro y capturas de los simuladores.

---

## Cómo correr las aplicaciones en tu compu

No requiere compilación ni dependencias de Node; solo un servidor HTTP local (necesario para `AudioWorklet` y módulos ES):

```bash
cd colchon-parlantes-sim
python3 -m http.server 8734
```

Y abrí en tu navegador:
- **Editor 2D:** http://localhost:8734/index.html
- **Galería 3D:** http://localhost:8734/gallery3d.html *(si abrís ambos a la vez, se sincronizan automáticamente)*
- **Laboratorio de Pulsos (WAV → 1-Bit):** http://localhost:8734/lab-pulsos.html

---

## Resumen del Kit Piloto de Escritorio (1 a 8 parlantes en protoboard)

El hardware de pulsos `0/1` es **el mismo** tanto para nubes granulares espaciales como para reconstrucción lo-fi de WAVs (todo cambia por software):

- **Microcontrolador:** **ESP32 SuperMini** (para arrancar hoy: solo usa 3 pines `DATA`, `CLK`, `LATCH`; para el colchón definitivo con 4 potes + USB-MIDI nativo + 16 MB Flash, escalar a **ESP32-S3 DevKitC-1 N16R8**).
- **Shift Register (Serial → Paralelo):** **`74HC595N` (DIP-16)** — *importante: con ESP32 (3.3V) alimentar el `74HC595N` desde `3V3` del ESP32; el `ULN2803AP` dispara sin problema desde `3.3V`.* (Evitar `SO16` SMD y evitar `74HC165` que es paralelo→serial).
- **Driver de potencia (8 canales):** **`ULN2803AP` (DIP-18)** — `Pin 9 (GND)` común con ESP32 y fuente 5V; `Pin 10 (COM)` a `+5V`.
- **Resistencias limitadoras:** **`15 Ω · 1W` metal film `±1%` (PR01)** — 1 en serie por parlante (~174 mA pico, ~0,24W en el parlante: imposible quemarlo incluso en DC fijo).
- **Parlantes:** **Mylar `36 mm · 8 Ω · 0,5 W`** (arrancar con 8–10 unidades; escalar a 32 sumando 3 pares más de `74HC595N` + `ULN2803AP` en cadena `QH' → SER`).
- **Desacople y alimentación:** capacitores cerámicos `100 nF` (`104`) en la alimentación de cada `74HC595N`, `1000 µF / 16V` en el riel de `+5V`, y fuente `5V / 2A` para 8 parlantes (`5V / 10A` para los 32).

---

## Notas de física real y salvaguardas (validación en banco)

- **Regla obligatoria de firmware (bits en `0` en reposo):** cuando no haya pulsos ni audio activo, enviar siempre `0x00000000` (y mantener `OE#` con pull-up de `10 kΩ` al boot). Si los 8 canales de un `ULN2803AP` quedaran trabados en `HIGH` continuo (`174 mA × 8`), el encapsulado DIP-18 disiparía `~1,4 W` y calentaría; en `0` el consumo es `0 mA` y los chips trabajan fríos.
- **Expectativa acústica honesta (estética lo-fi / filtro peine):** al distribuir 32 fuentes en `1,88 m`, las diferencias de fase en agudos producen *comb filtering* real. La pieza **no busca fidelidad Hi-Fi**, sino textura espacial lo-fi, nubes granulares de pulsos y espectros crudos coloreados por la sala y la posición del oyente.
- **Test térmico y de volumen en protoboard:** un solo Mylar `36 mm` con `R = 15 Ω` suena suave (`~0,12–0,24 W`, tipo radio de bolsillo); el cuerpo real aparece al sumar `8 → 32` parlantes. Validar temperatura con el dedo en el `ULN2803AP` y en las resistencias de `15 Ω` durante 5 minutos antes de escalar a 32.
- **¿Y si después se pasa a `PAM8403` (Clase D)?** El `PAM8403` suma salida AC real en puente H (sin DC ni calor en resistencia) y permite mover parlantes más grandes (`3W`), pero requiere 16 placas + divisores de entrada para 32 canales y agrega piso de ruido/hiss en reposo; el `ULN2803AP` en `0` mantiene silencio absoluto.

---

## Referencias técnicas exploradas en el diseño
- **Jürgen Wothke (WebSID / Tiny'R'Sid):** técnicas C64 SID *digi-samples* (`$D418` 4-bit, `test-bit` 1-bit, PWM Digi, Ring Mod XOR).
- **Pex "Mahoney" Tufvesson (2014):** *Musik Run/Stop* — tabla de calibración `LUT[256]` con pesos no uniformes.
- **Manual original de S.A.M. (Software Automatic Mouth, C64, 1982):** síntesis formántica y artefactos de micro-huecos DMA del chip de video VIC (`LIGHTS 0/1` / `Screen Blank`).
