# Hardware — Waveshare ESP32-S3-Touch-AMOLED-1.75C

Referencias oficiales contrastadas:
- Producto: https://www.waveshare.com/esp32-s3-touch-amoled-1.75c.htm
- Wiki: https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.75C
- Repositorio oficial: https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75C

## Especificaciones verificadas

- **MCU**: ESP32-S3R8 (Xtensa LX7 dual-core hasta 240 MHz), **8 MB PSRAM Octal** integrada.
- **Flash externa**: 16 MB o 32 MB NOR Flash según revisión exacta de placa adquirida (*pendiente contrastar físicamente*).
- **Pantalla**: AMOLED circular 1,75", **466 × 466 px**, controlador **Chipone CO5300** vía QSPI (`CS=12`, `PCLK=38`, `D0..D3=4..7`, `RST=39`).
- **Táctil**: Capacitivo **CST9217** por I2C (`INT=11`, `RST=40`).
- **Audio**: DAC/Códec altavoz **ES8311** + ADC doble micrófono **ES7210** por I2S (`SCLK=9`, `LRCK=45`, `MCLK=42`, `DOUT=8`, `DSIN=10`, `PA_CTRL=46`) con circuito de cancelación de eco integrado.
- **Gestión de energía e IMU**: PMIC **AXP2101** (conector batería Li-ion 3,7 V), IMU 6 ejes **QMI8658** y RTC **PCF85063**.

## Advertencias y verificación física obligatoria (§4.2 y §25)

1. **Batería**: No asumir que la unidad adquirida incluye batería aunque el anuncio (~49,39 €) fuese ambiguo; inspeccionar conector JST y configurar curvas de carga en `AXP2101` solo tras comprobar presencia y capacidad real de celda.
2. **Dimensiones de carcasa**: Descartadas las cotas `53 × 15 mm` de renders previos; tomar medidas reales con calibre sobre la unidad física antes de imprimir carcasa.
3. **Compilación del firmware**: El código en `/firmware/esp32s3` requiere **ESP-IDF v5.x** (`idf.py set-target esp32s3 && idf.py build flash monitor`) junto con los componentes BSP oficiales de Waveshare (`CO5300` / `ES8311` / `ES7210`). No se compila desde Node/Vite.
