# Plan Maestro de Construcción — *Colchón-Matriz de 32 Parlantes (1-Bit)*

Manual técnico-escultórico completo para llevar la obra desde el primer pulso con **1 solo parlante en protoboard** hasta la instalación definitiva de **32 parlantes Mylar 36 mm** montados en trama *dithering* sobre un **núcleo Bonnell colgado del techo (vertical u horizontal)**, controlado por **ESP32-S3** (MIDI/OSC + caja física de perillas).

---

## 1. Arquitectura Final del Sistema

```mermaid
flowchart LR
  PSU["Fuente 5V / 10A + Fusible 7.5A"] -->|"+5V / GND (1,5 mm² en estrella)"| M1["Módulo 1 (CH 0–7)"]
  PSU --> M2["Módulo 2 (CH 8–15)"]
  PSU --> M3["Módulo 3 (CH 16–23)"]
  PSU --> M4["Módulo 4 (CH 24–31)"]

  MIDI["DAW / Controlador (USB-MIDI / Wi-Fi OSC)"] --> ESP["ESP32-S3 DevKit"]
  POTS["Caja física: 4 Potes (ADC1) + 2 Botones"] --> ESP

  ESP -->|"SPI 10 MHz: DATA, CLK, LATCH, OE#"| M1
  M1 -->|"QH' → SER"| M2
  M2 -->|"QH' → SER"| M3
  M3 -->|"QH' → SER"| M4

  M1 -->|"8× R 15Ω 1W"| S1["Parlantes 0–7 (Mylar 36mm)"]
  M2 -->|"8× R 15Ω 1W"| S2["Parlantes 8–15 (Mylar 36mm)"]
  M3 -->|"8× R 15Ω 1W"| S3["Parlantes 16–23 (Mylar 36mm)"]
  M4 -->|"8× R 15Ω 1W"| S4["Parlantes 24–31 (Mylar 36mm)"]
```

### Decisiones técnicas críticas (resueltas para evitar problemas reales)
- **Alimentación lógica del shift register (¡clave!):** Un `74HC595` alimentado a `5V` espera $V_{IH} \ge 3,5\text{ V}$ y puede fallar al recibir `3,3V` del ESP32-S3 a 10 MHz. **Solución:** usar **`74HCT595` alimentado a 5V** (dispara limpio desde `2,0V` y entrega `5V` plenos al `ULN2803A`) **o bien `74HC595` alimentado a `3,3V`**.
- **Antipop de arranque (`OE#`):** Conectar el pin 13 (`OE#`) de los 4 shift registers juntos a `GPIO 13` del ESP32-S3 con una resistencia **pull-up de `10 kΩ` a `3,3V`**. Así, al enchufar o resetear la placa, los 32 parlantes permanecen mudos y sin consumo hasta que el firmware limpia los registros y habilita las salidas.
- **Protección térmica para Mylar 36 mm (0,5W · 8 Ω):** Con `5V` de fuente, caída del `ULN2803A` ($\approx 1\text{ V}$) y resistencia serie de **`15 Ω · 1W`**:
  - Corriente por canal activo: $I \approx 4\text{ V} / (15 + 8)\ \Omega \approx 174\text{ mA}$.
  - Potencia en el parlante encendido: $0,24\text{ W}$ pico ($\approx 0,12\text{ W}$ promedio en modo WAV) — imposible quemar el parlante aunque un bug trabe un bit en `HIGH`.
  - Corriente máxima por chip `ULN2803A` (8 canales en `HIGH` simultáneo): $1,39\text{ A}$ (seguro por debajo del límite de $2,5\text{ A}$ por encapsulado).
  - Consumo total de los 32 parlantes: **~2,8 A promedio** en modo WAV, **~5,6 A pico máximo** → fuente recomendada **5V / 10A**.

---

## 2. Mapa Exacto de Pines (`ESP32-S3 DevKit`)

> [!IMPORTANT]
> En el **ESP32-S3**, los pines de **ADC1** (compatibles con Wi-Fi activo) son `GPIO 1` a `GPIO 10`, distintos al ESP32 clásico. Además, `GPIO 19` y `GPIO 20` corresponden al **USB nativo** (USB-MIDI): no los uses para otra cosa.

| Función | Pin ESP32-S3 | Conexión destino | Notas |
| :--- | :---: | :--- | :--- |
| **SPI DATA (MOSI)** | `GPIO 11` | `74HCT595 #1` Pin 14 (`SER`) | Cadena serie `QH'` (Pin 9) → `SER` del siguiente |
| **SPI CLK (SCK)** | `GPIO 12` | Todos los `74HCT595` Pin 11 (`SRCLK`) | En paralelo, tramos cortos (< 15 cm) |
| **SPI LATCH (CS)** | `GPIO 10` | Todos los `74HCT595` Pin 12 (`RCLK`) | Actualiza los 32 bits en el mismo instante |
| **Output Enable (`OE#`)** | `GPIO 13` | Todos los `74HCT595` Pin 13 (`OE#`) | **Pull-up `10 kΩ` a `3,3V`** (silencio al boot) |
| **Potenciómetro 1** | `GPIO 4` *(ADC1)* | Cursor Pot 1 (`10 kΩ` lineal) | Densidad / Frecuencia / Dispersión Temporal |
| **Potenciómetro 2** | `GPIO 5` *(ADC1)* | Cursor Pot 2 (`10 kΩ` lineal) | Ancho de pulso / Spread / Refresco SPI |
| **Potenciómetro 3** | `GPIO 6` *(ADC1)* | Cursor Pot 3 (`10 kΩ` lineal) | Micro-Pitch / Duty / Drive |
| **Potenciómetro 4** | `GPIO 7` *(ADC1)* | Cursor Pot 4 (`10 kΩ` lineal) | Ganancia / Parámetro extra |
| **Botón Modo** | `GPIO 15` | Pulsador a `GND` (`INPUT_PULLUP`) | Alterna Modo 1 / Modo 2 / Modo 3 |
| **Botón Sub-modo / Play** | `GPIO 16` | Pulsador a `GND` (`INPUT_PULLUP`) | Sub-modo o siguiente WAV |
| **LEDs de Modo (3×)** | `GPIO 17, 18, 21` | 3× LED + `R 330 Ω` a `GND` | Indican visualmente el modo activo en el borde |
| **USB-MIDI Nativo** | Puerto USB-OTG | PC / Mac / Hub MIDI | Plug-and-play (TinyUSB) |

---

## 3. Lista de Materiales (BOM) y Compra Escalonada (Argentina)

Dividimos la compra en **Etapa Piloto (1 a 8 parlantes)** y **Ampliación a 32 parlantes**, para validar el sonido real antes de invertir en todo.

### A. Electrónica (32 canales completos)

| Cant. | Componente | Etapa 1 (Piloto 8) | Etapa 2 (Escalar a 32) | Estimado ARS (Total 32) |
| :---: | :--- | :---: | :---: | :---: |
| 1 | **ESP32-S3 DevKit** (8 o 16 MB Flash, doble USB-C) | 1 | — | \$22.000 – \$32.000 |
| 4 | **`74HCT595`** (o `74HC595`) DIP-16 + zócalos | 1 | +3 | \$4.000 – \$8.000 |
| 4 | **`ULN2803A`** DIP-18 + zócalos | 1 | +3 | \$10.000 – \$20.000 |
| 36 | **Parlantes Mylar 36 mm · 8 Ω · 0,5W** *(4 de repuesto)* | 10 (1 pack) | +30 (3 packs) | \$60.000 – \$90.000 |
| 35 | **Resistencias `15 Ω · 1W`** *(+ 1× `10 kΩ` + 3× `330 Ω`)* | 10 | +25 | \$5.000 – \$10.000 |
| 4 | **Capacitores `1000 µF / 16V`** + **8× `100 nF`** cerámicos | 1 + 2 | +3 + 6 | \$4.000 – \$7.000 |
| 1 | **Fuente Switching 5V / 10A** (metálica tipo LED) + cable 220V | 1 *(o 5V 3A para banco)* | 1 | \$18.000 – \$28.000 |
| 1 | **Portafusible aéreo + fusible rápido 7,5A / 8A** | 1 | — | \$2.000 – \$4.000 |
| 4 | **Potenciómetros `10 kΩ` lineales** + perillas + 2 pulsadores | 2 | +2 | \$8.000 – \$14.000 |
| — | **Placas perforadas (o PCB modular), borneras 2 pines (×32), protoboard, cables 1,5 mm² (rojo/negro)** | Base | Resto | \$18.000 – \$30.000 |
| 2 | **Carretes alambre esmaltado 0,30–0,35 mm** *(o 80 m cable paralelo fino negro 2×0,25 mm²)* | 15 m | +65 m | \$18.000 – \$30.000 |

### B. Escultura, Fijación y Colgado Dual

| Cant. | Ítem | Notas | Estimado ARS |
| :---: | :--- | :--- | :---: |
| 1 | **Colchón usado de 1 plaza de resortes Bonnell** | Desarmado completo hasta dejar solo el esqueleto metálico | \$0 – \$35.000 |
| 1 | **Pomo silicona NEUTRA transparente o negra** | **¡Nunca acética!** (la acética oxida el acero y las soldaduras) | \$8.000 – \$12.000 |
| 1 | **Bolsa de precintos negros finos (2,5 × 100 mm)** + alambre de fardo fino / recocido | Para atar los 32 parlantes y guiar el cableado por los helicoidales | \$4.000 – \$7.000 |
| 1 | **Tubo termocontraíble 2 mm y 3 mm** | Alivio de tensión obligatorio en los pads de cada Mylar 36 mm | \$3.000 – \$5.000 |
| 1 | **Kit colgado dual:** 10 m cable de acero 2 mm, 4 mosquetones/grilletes, 16 prensacables, 4 tarugos metálicos/cáncamos de techo | Soporta > 60 kg (la obra completa pesa ~10–13 kg) | \$15.000 – \$25.000 |
| 1 | **Caja estanca o de acrílico/aluminio chata** (~18 × 10 × 4 cm) | Para alojar ESP32-S3, los 4 módulos y los 4 potes en un borde del marco | \$10.000 – \$18.000 |

**Presupuesto total estimado (32 parlantes completos en Argentina):** **~\$210.000 – \$375.000 ARS** *(y arrancás la Fase 1 y 2 con menos de ~\$75.000 ARS)*.

---

## 4. Plan de Construcción Paso a Paso (de 1 a 32 parlantes)

### Fase 1 — Prueba Mínima en Banco: 1 y 4 parlantes (Protoboard)
**Objetivo:** Validar la física real del Mylar 36 mm, verificar niveles de volumen y confirmar que no haya ruido ni recalentamiento antes de soldar una placa.

1. **Circuito de 1 parlante:**
   - Conectá `ESP32-S3` (`GPIO 11`) → `ULN2803A` Pin 1 (`IN1`).
   - `ULN2803A` Pin 9 (`GND`) unido al `GND` del ESP32-S3 y de la fuente `5V`.
   - `ULN2803A` Pin 10 (`COM`) → `+5V`.
   - `ULN2803A` Pin 18 (`OUT1`) → `R 15 Ω (1W)` → terminal `(-)` del Mylar 36 mm; terminal `(+)` del Mylar → `+5V`.
   - Agregá el capacitor `1000 µF` entre `+5V` y `GND` junto al chip.
2. **Pruebas acústicas obligatorias con 1 parlante:**
   - **Test de pulso único:** disparar pulsos de `0,15 ms`, `0,5 ms`, `1,5 ms` y `3 ms`. Escuchar el cambio de timbre (*tik* ↔ *tok*) y comprobar que la resistencia `15 Ω` no entibia.
   - **Test de frecuencia:** barrer de `15 Hz` a `450 Hz` para comprobar el volumen real del Mylar 36 mm al aire libre.
   - **Test de acople mecánico:** apoyar la espalda del parlante contra un resorte metálico o rejilla de acero (usando un poco de masa/cinta o precinto) y comparar en el acto el sonido en el aire vs. excitando el metal.
3. **Escalado a 4 parlantes con `74HCT595` (SPI):**
   - Intercalá `1× 74HCT595` entre el ESP32-S3 (`GPIO 10, 11, 12, 13`) y el `ULN2803A` (con `100 nF` entre pines 16 y 8 del `74HCT595` y pull-up `10 kΩ` en `OE#`).
   - Verificá por SPI a **10 MHz** un patrón *walking-1* (prende 1, 2, 3, 4 en secuencia) y un reset de placa confirmando **cero pop** al encender.

> [!TIP]
> **Criterio de paso de Fase 1:** Los 4 parlantes disparan limpios por SPI a 10 MHz, `OE#` evita chasquidos al prender, y el `ULN2803A` + resistencias `15 Ω` trabajan fríos tras 5 minutos de onda continua al 50%.

---

### Fase 2 — Primer Módulo Soldado (8 parlantes) + Validación del DAC en el Aire
**Objetivo:** Construir el **bloque estándar replicable de 8 canales** y comprobar físicamente el truco del WAV en el aire antes de fabricar los otros 3 módulos.

1. **Armar el Módulo #1 (en placa perforada de ~5 × 7 cm):**
   - Incluye: `1× 74HCT595` (en zócalo) + `1× ULN2803A` (en zócalo) + `8× R 15 Ω (1W)` + `1× 1000 µF` + `2× 100 nF` + bornera de entrada de bus (`DATA_IN`, `CLK`, `LATCH`, `OE#`, `VCC_LOG`, `GND`) + bornera de salida en cadena (`DATA_OUT` desde Pin 9 `QH'`, `CLK`, `LATCH`, `OE#`, `VCC_LOG`, `GND`) + borneras para los 8 parlantes + riel `+5V` común grueso.
   - *Consejo:* dejá este diseño prolijo y simétrico porque los Módulos #2, #3 y #4 serán **copias idénticas**.
2. **Prueba real de audio con 8 parlantes (3 bits espaciales):**
   - Colocá los 8 parlantes juntos sobre la mesa (o atados temporalmente a una zona del colchón) separados ~10–15 cm entre sí.
   - Cargá un sketch de prueba en el ESP32-S3 reproduciendo uno de tus WAVs (16 kHz, 8 bits en `LittleFS`) mapeado a `0..8` parlantes con cuantización local + *dither* TPDF (sin rotación periódica fija!).
   - **Validación clave de volumen:** escuchalo a `1,5 m`. Si sentís que el volumen es el adecuado, dejás `R = 15 Ω`. Si querés un poco más de pegada en sala grande, podés probar bajar a `R = 12 Ω (1W)` (200 mA/canal, 0,32W pico — sigue siendo seguro para Mylar 0,5W).

> [!WARNING]
> No bajes de `10 Ω` con parlantes de `0,5W` en modo WAV continuo: a `10 Ω` cada parlante disipa ~0,4W pico y los 8 canales en un `ULN2803A` ya se acercan al techo térmico del chip si quedan activos largo rato. `12 Ω` a `15 Ω` es la zona dulce.

---

### Fase 3 — Preparación del Núcleo Bonnell y Sistema de Colgado Dual
**Objetivo:** Dejar la estructura escultórica lista, limpia y segura para colgar tanto **vertical** como **horizontal**.

1. **Desarmado del colchón:**
   - Cortá la funda perimetral, retirá tela, guata, espuma y fieltro duro hasta dejar el **núcleo Bonnell 100% desnudo** (marco de acero perimetral + ~11 × 22 resortes bicónicos + espirales helicoidales).
   - Limpiá pelusas y grasa de fábrica con alcohol isopropílico o aguarrás; si querés preservar el brillo crudo del acero sin que se oxide, dale una mano fina de **laca transparente mate en aerosol** (en capas livianas para no amortiguar la vibración).
2. **Instalación de los 4 puntos de anclaje duales:**
   - Colocá **4 grilletes o anillas** abrazando el marco perimetral grueso en las 4 esquinas (a ~12–15 cm de cada vértice para repartir la carga sin deformar el rectángulo).
   - **Colgado Vertical (pantalla):** usás 2 cables de acero de 2 mm desde los 2 puntos superiores hasta el techo (altura sugerida del borde inferior: 35–45 cm del piso).
   - **Colgado Horizontal (cielo):** usás 4 cables de acero de 2 mm desde las 4 esquinas hasta el techo, regulando los prensacables para nivelarlo a ~2,05–2,15 m del piso (o más bajo si se escucha recostado).
   - **Seguridad:** la obra terminada pesa **~10 a 13 kg**. Anclá siempre a losa/viga con tarugos metálicos de expansión (no a durlock sin perfil estructural) y doblá los prensacables en pares (2 por cada ojal).

---

### Fase 4 — Trama *Dithering*, Montaje de los 32 Parlantes y Cableado
**Objetivo:** Traducir tu trama exacta del simulador al núcleo Bonnell con soldaduras duraderas y estética limpia.

1. **Congelar el mapa de coordenadas:**
   - En el simulador (`http://localhost:8732`), elegí o editá la trama definitiva sobre los `11 × 22` aros y tocá **`Exportar Mapa ESP32 (.h)`**.
   - Contá las filas y columnas reales de tu colchón Bonnell (si tu colchón tiene por ejemplo `10 × 21` en vez de `11 × 22`, ajustamos esas 2 constantes antes de exportar).
   - Marcá con **32 cintitas de papel numeradas (`00` a `31`)** exactamente los 32 cruces elegidos sobre la cara grande de apoyo, ordenados en 4 grupos físicos de 8 (Módulo 1 = zona baja, Módulo 2 = media-baja, Módulo 3 = media-alta, Módulo 4 = zona alta — esto hace el cableado y el modo *Espectrograma 2D* súper intuitivos!).
2. **Pre-cableado en mesa de los 32 parlantes (paso crítico de durabilidad):**
   - Los pads traseros del Mylar 36 mm son muy pequeños y frágiles. Soldá cada cable con soldador a temperatura media (~320 °C, toque rápido de 1–2 s para no derretir la membrana Mylar!), y colocá **una gota de silicona neutra + 1 cm de termocontraíble** fijando el cable al borde metálico del parlante como alivio de tensión (*strain relief*).
   - Usá cables finos trenzados (cobre esmaltado 0,35 mm trenzado de a pares, o cable paralelo negro 2×0,25 mm²): etiquetá el extremo libre con su número `00..31` y polaridad (`+5V` común vs. retorno al driver).
3. **Fijación directa al cruce de resortes:**
   - Apoyá cada Mylar 36 mm sobre el cruce de dos aros y el espiral helicoidal, mirando hacia afuera de la cara principal.
   - Fijalo con **1 o 2 precintos negros finos** (pasando sobre el borde metálico del parlante sin apretar la membrana frontal) o alambre fino recocido + una **gota de silicona neutra** en el apoyo trasero para que no vibre suelto ni chicharee contra el alambre.
4. **Ruteo invisible del cableado:**
   - Llevá los pares trenzados atados a lo largo de los alambres helicoidales hacia el borde donde irá la caja de electrónica.
   - *Truco de orden:* agrupá los cables en 4 mazos finos de 8 canales (uno por cada módulo `ULN2803A`) y evitá que los cables cuelguen flojos por dentro de los resortes (se ven en la sombra y pueden vibrar).

---

### Fase 5 — Escalado a 32 Canales (4 Módulos) + Caja de Control Física
**Objetivo:** Integrar los 4 módulos de 8 canales, la alimentación de potencia y los controles táctiles en el borde del marco.

1. **Construcción de los Módulos #2, #3 y #4:**
   - Replicá el Módulo #1 tres veces más y conectá la cadena SPI:
     - `ESP32-S3` → `Módulo 1` → `Módulo 2` → `Módulo 3` → `Módulo 4` (`QH'` → `SER`; `CLK`, `LATCH` y `OE#` en paralelo).
   - **Distribución de potencia en estrella:** NO encadenes `+5V` y `GND` de potencia en serie por pistas finitas de placa perforada (los últimos módulos tendrían caída de tensión). Llevá un par grueso de **cable 1,5 mm²** directo desde la fuente `5V / 10A` (pasando por el fusible de `7,5A`) hasta una bornera central, y de ahí 4 ramales cortos a cada módulo + `GND` común al ESP32-S3.
2. **Montaje de la caja de electrónica en el borde del marco:**
   - Instalá en el frente/lateral de la caja los **4 potenciómetros (`GPIO 4, 5, 6, 7`)**, los **2 botones (`GPIO 15, 16`)**, los **3 LEDs de modo (`GPIO 17, 18, 21`)** y dejá accesible el **USB-C nativo del ESP32-S3** (para MIDI) y la entrada de 5V (si la fuente `5V / 10A` queda arriba en el techo o en el piso, bajás solo un cable de potencia envainado siguiendo una de las lingas de acero).
3. **Protocolo de encendido progresivo (¡no conectar todo de golpe!):**
   - **Paso A:** Encendé sin parlantes conectados; verificá `5,0V` en la fuente, `3,3V` en el ESP32-S3 y que `OE#` mantenga todas las salidas en reposo.
   - **Paso B:** Conectá de a **1 módulo por vez** (8 → 16 → 24 → 32 parlantes) corriendo un sketch de **barrido secuencial 0 → 31**. Verificá que el parlante físico que suena coincida exactamente con su índice en `speakers_map.h` y que la corriente suba de forma pareja (~174 mA por parlante).
   - **Paso C:** Prueba de estrés de 5 minutos con WAV continuo a `Drive = 1.2×` tocando con el dedo los `ULN2803A` y las resistencias de `15 Ω`: deben quedar tibios, nunca queman.

---

### Fase 6 — Firmware Definitivo (ESP32-S3 Dual-Core) y Calibración en Sala
**Objetivo:** Llevar al hardware exactamente la arquitectura DSP probada en el simulador, aprovechando los dos núcleos del ESP32-S3.

1. **Separación por núcleos (cero *jitter* en el audio):**
   - **Core 1 (Tiempo Real — prioridad alta):**
     - Timer hardware / ISR a **`16 kHz`** (o `20 kHz`) que envía los **4 bytes (32 bits)** por `SPI2` a **10 MHz** (~3,2 µs de transferencia) y pulsa `LATCH`.
     - Corre los **3 modos** validados en el simulador:
       1. *Modo 1 — Nube de pulsos:* disparador Poisson por canal, ancho de pulso `0,1–4 ms`, micro-ráfagas de 2–3 ciclos.
       2. *Modo 2 — Frecuencia / Pulsar 2D:* Acorde 2D (usando `SPEAKERS[i].yNorm`), Drone microtonal, Hocketting viajero, Onda 2D.
       3. *Modo 3 — WAV DAC C64:* lectura desde `LittleFS` (flash interna de 8/16 MB) o microSD con los 4 mapeos (`Dithering 5-bit` con offset aleatorio, `Espectrograma 2D` con crossover complementario de 1 polo sin resonancia, `Termómetro`, `Sigma-Delta`) + `Dispersión Temporal (0–140 ms)` sin rotación periódica para evitar pitidos de 2/4 kHz.
   - **Core 0 (Control y Conectividad):**
     - **USB-MIDI nativo** (TinyUSB): notas para disparar nodos/frecuencias/velocidad de WAV + CCs mapeados a parámetros.
     - **Wi-Fi OSC (UDP):** recibe mensajes `/colchon/mode`, `/colchon/density`, `/colchon/spread`, `/colchon/wav` desde Ableton, Max, Pure Data o TouchOSC.
     - **Lectura de los 4 potes (`ADC1`) + 2 botones** con suavizado exponencial (*EMA*) para que no salten valores.
2. **Calibración acústica final en la sala:**
   - Escuchá la pieza primero en **Vertical** a `1,5 m` y luego a `0,25 m` recorriendo los 4 niveles del *Espectrograma 2D*.
   - Si algún resorte específico del colchón zumba o golpea metálico de forma molesta, insertá un pequeño tope de goma EVA o silicona en esa unión puntual (sin amortiguar el resto del colchón).
   - Probá el cambio a **Horizontal (cielo)** ajustando en el firmware el flag `ORIENTATION` (o con un preset) para que el paneo y la ola temporal roten según el colgado.

---

## 5. Checklist Rápido de Hitos

- [ ] **Hito 1:** Comprar kit piloto (ESP32-S3, 1× `74HCT595`, 1× `ULN2803A`, 10× Mylar 36 mm, resistencias `15 Ω 1W`, fuente 5V).
- [ ] **Hito 2:** Validar 1 parlante + acople a resorte + 4 parlantes por SPI en protoboard.
- [ ] **Hito 3:** Soldar Módulo #1 (8 canales) y validar WAV DAC en el aire (ajustar `15 Ω` vs. `12 Ω` si hace falta).
- [ ] **Hito 4:** Desarmar colchón Bonnell, limpiar/laquear e instalar los 4 puntos de colgado dual.
- [ ] **Hito 5:** Exportar `speakers_map.h`, montar los 32 parlantes en trama *dithering* y cablear los 4 mazos.
- [ ] **Hito 6:** Soldar Módulos #2–#4 + caja de potes/MIDI + prueba secuencial `0 → 31`.
- [ ] **Hito 7:** Flashear firmware definitivo Dual-Core (3 modos + USB-MIDI + OSC) y calibrar en sala.
