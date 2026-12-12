# Galería Visual Completa — Nubepulsos (Colchón-Matriz de 32 Parlantes)

Archivo visual completo de todo el proceso de diseño: ángulos de cámara en la **Galería 3D (Three.js)**, **Interfaz de Sonido 2D**, **Laboratorio de Pulsos (WAV → 1-Bit)**, renders del **dispositivo físico**, diagramas técnicos SVG y estudios conceptuales previos.

← [Volver al README principal](../README.md)

---

## 1. Galería 3D (Three.js) — Ángulos de Cámara

| Vertical · Encuadre Foto (UI 3D) | Vertical · Macro Mylar 36 mm (`0,43 m`) |
| :---: | :---: |
| ![3D Vertical Encuadre Foto](images/galeria-3d/01_3d_vertical_encuadre_foto.png) | ![3D Vertical Macro Mylar](images/galeria-3d/02_3d_vertical_macro_mylar.png) |

| Vertical · Espalda y Sombras | Horizontal a `2,30 m` · Vista General |
| :---: | :---: |
| ![3D Vertical Espalda y Sombras](images/galeria-3d/03_3d_vertical_espalda_sombras.png) | ![3D Horizontal General](images/galeria-3d/04_3d_horizontal_230m_general.png) |

### Horizontal a `2,30 m` · Vista Desde Abajo (Cielo)
![3D Horizontal Desde Abajo](images/galeria-3d/05_3d_horizontal_230m_desde_abajo.png)

---

## 2. Interfaz de Sonido 2D (`index.html`)

| Modo 1 · Nube de Pulsos (Grilla Orgánica) | Modo 2 · Frecuencia 2D / Pulsar |
| :---: | :---: |
| ![Interfaz 2D Modo 1 Nube](images/interfaz-2d/01_2d_modo1_nube_pulsos.png) | ![Interfaz 2D Modo 2 Frecuencia](images/interfaz-2d/02_2d_modo2_frecuencia_2d.png) |

### Modo 3 · WAV DAC C64 (Orientación Horizontal)
![Interfaz 2D Modo 3 WAV DAC](images/interfaz-2d/03_2d_modo3_wav_dac_c64.png)

---

## 3. Laboratorio de Sampleo con Pulsos (`lab-pulsos.html`)

| Estación 04 · DAC Espacial en el Aire (`$D418 → 32`) | Estación 06 · Truco de Mahoney (`28×15Ω + 4×LSB`) |
| :---: | :---: |
| ![Lab Estación 04 DAC 32](images/lab-pulsos/01_lab_estacion04_dac_espacial_32.png) | ![Lab Estación 06 Mahoney](images/lab-pulsos/02_lab_estacion06_mahoney_8bit.png) |

| Estación 07 · Espectrograma 4 Bandas + Glitch VIC | Estación 08 · Partitura `.c32` Pianola (`32×T`) |
| :---: | :---: |
| ![Lab Estación 07 Espectrograma VIC](images/lab-pulsos/03_lab_estacion07_espectrograma_vic.png) | ![Lab Estación 08 Pianola c32](images/lab-pulsos/04_lab_estacion08_pianola_c32.png) |

---

## 4. Dispositivo — Renders del Colchón Bonnell & Mylar 36 mm

### Vistas Principales (Escala Real 36 mm, Horizontal Cielo y Macro)

| Vertical · Escala Real Mylar 36 mm | Vertical · Mylar Real V4 |
| :---: | :---: |
| ![Colchón Vertical 36mm Real](images/dispositivo/01_colchon_vertical_36mm_real.jpg) | ![Colchón Vertical Mylar V4](images/dispositivo/02_colchon_vertical_mylar_v4.jpg) |

| Horizontal · Colgado en el Cielo | Detalle Macro · Montaje sobre Resortes (A) |
| :---: | :---: |
| ![Colchón Horizontal Cielo](images/dispositivo/03_colchon_horizontal_cielo.jpg) | ![Colchón Detalle Macro A](images/dispositivo/04_colchon_detalle_macro_a.jpg) |

| Detalle Macro · Cableado y Conos (B) | Detalle Macro · Encuadre Cercano (C) |
| :---: | :---: |
| ![Colchón Detalle Macro B](images/dispositivo/05_colchon_detalle_macro_b.jpg) | ![Colchón Detalle Macro C](images/dispositivo/06_colchon_detalle_macro_c.jpg) |

### Estudios de Trama (Grilla Orgánica, Grilla 4×8 y Dithering)

| Grilla Orgánica V3 (A) | Grilla Orgánica V3 (B) |
| :---: | :---: |
| ![Grilla Orgánica V3 A](images/dispositivo/07_colchon_vertical_grilla_organica_v3a.jpg) | ![Grilla Orgánica V3 B](images/dispositivo/08_colchon_vertical_grilla_organica_v3b.jpg) |

| Grilla Orgánica V3 (C) | Grilla Regular 4×8 |
| :---: | :---: |
| ![Grilla Orgánica V3 C](images/dispositivo/09_colchon_vertical_grilla_organica_v3c.jpg) | ![Grilla 4x8](images/dispositivo/10_colchon_vertical_grilla_4x8.jpg) |

| Orgánico V2 (A) | Orgánico V2 (B) |
| :---: | :---: |
| ![Orgánico V2 A](images/dispositivo/11_colchon_vertical_organico_v2a.jpg) | ![Orgánico V2 B](images/dispositivo/12_colchon_vertical_organico_v2b.jpg) |

| Orgánico V2 (C) | Vertical Dithering V1 |
| :---: | :---: |
| ![Orgánico V2 C](images/dispositivo/13_colchon_vertical_organico_v2c.jpg) | ![Vertical Dithering V1](images/dispositivo/14_colchon_vertical_dithering_v1.jpg) |

---

## 5. Diagramas Técnicos y Escala (SVG)

| Circuito Base de 8 Parlantes (`74HC595` + `ULN2803A`) | Comparación Escala Mylar `36 mm` vs `50 mm` |
| :---: | :---: |
| ![Circuito 8 Parlantes](circuito_8_parlantes.svg) | ![Comparación 36mm vs 50mm](comparacion_36mm_vs_50mm.svg) |

### Esquema Estructural del Núcleo Bonnell
![Concepto Colchón Resortes](concept_colchon_resortes.svg)

---

## 6. Evolución Conceptual Previa (Estudios Iniciales)

Exploraciones escultóricas anteriores a converger en el núcleo Bonnell:

| Concepto A · Percanta (1) | Concepto A · Percanta (2) |
| :---: | :---: |
| ![Concepto A 1](images/conceptos-previos/01_concepto_a_percanta_1.jpg) | ![Concepto A 2](images/conceptos-previos/02_concepto_a_percanta_2.jpg) |

| Concepto B · Sauce (1) | Concepto B · Sauce (2) |
| :---: | :---: |
| ![Concepto B 1](images/conceptos-previos/03_concepto_b_sauce_1.jpg) | ![Concepto B 2](images/conceptos-previos/04_concepto_b_sauce_2.jpg) |

| Concepto C · Nube Modular (1) | Concepto C · Nube Modular (2) |
| :---: | :---: |
| ![Concepto C 1](images/conceptos-previos/05_concepto_c_nube_modular_1.jpg) | ![Concepto C 2](images/conceptos-previos/06_concepto_c_nube_modular_2.jpg) |

| Concepto V2 · Sauce Casco (1) | Concepto V2 · Sauce Casco (2) |
| :---: | :---: |
| ![Concepto V2 Sauce 1](images/conceptos-previos/07_concepto_v2_sauce_casco_1.jpg) | ![Concepto V2 Sauce 2](images/conceptos-previos/08_concepto_v2_sauce_casco_2.jpg) |

| Concepto V2 · Domo Aéreo (1) | Concepto V2 · Domo Aéreo (2) |
| :---: | :---: |
| ![Concepto V2 Domo 1](images/conceptos-previos/09_concepto_v2_domo_aereo_1.jpg) | ![Concepto V2 Domo 2](images/conceptos-previos/10_concepto_v2_domo_aereo_2.jpg) |

| Concepto V2 · Domo Aéreo (Final) | Concepto V2 · Inmersión Humana (1) |
| :---: | :---: |
| ![Concepto V2 Domo Final](images/conceptos-previos/11_concepto_v2_domo_aereo_final.jpg) | ![Concepto V2 Inmersión 1](images/conceptos-previos/12_concepto_v2_inmersion_humana_1.jpg) |

### Concepto V2 · Inmersión Humana (2)
![Concepto V2 Inmersión 2](images/conceptos-previos/13_concepto_v2_inmersion_humana_2.jpg)
