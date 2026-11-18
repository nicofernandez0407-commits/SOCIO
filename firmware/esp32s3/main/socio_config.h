#pragma once

// Hardware: Waveshare ESP32-S3-Touch-AMOLED-1.75C
// Official BSP references: https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75C

#define SOCIO_DISPLAY_WIDTH       466
#define SOCIO_DISPLAY_HEIGHT      466

// Display CO5300 QSPI Pins (Verified from Waveshare BSP)
#define PIN_LCD_CS                12
#define PIN_LCD_PCLK              38
#define PIN_LCD_DATA0             4
#define PIN_LCD_DATA1             5
#define PIN_LCD_DATA2             6
#define PIN_LCD_DATA3             7
#define PIN_LCD_RST               39

// Shared I2C Bus (Touch CST9217 + ES8311 + ES7210)
#define PIN_I2C_SDA               15
#define PIN_I2C_SCL               14
#define CST9217_I2C_ADDR          0x5A

// Touch CST9217 Pins
#define PIN_TOUCH_INT             11
#define PIN_TOUCH_RST             40

// Audio Subsystem (ES8311 DAC + ES7210 Dual-Mic ADC)
#define PIN_I2S_SCLK              9
#define PIN_I2S_LRCK              45
#define PIN_I2S_MCLK              42
#define PIN_I2S_DOUT              8
#define PIN_I2S_DSIN              10
#define PIN_PA_CTRL               46

// Onboard Boot / Interaction Button
#define PIN_BOOT_BTN              0

// Audio Stream Format (Gemini Live API contract)
#define SOCIO_MIC_SAMPLE_RATE     16000
#define SOCIO_SPK_SAMPLE_RATE     24000

// Idle power management thresholds
#define SOCIO_SLEEP_TIMEOUT_MS    90000
#define SOCIO_REST_TIMEOUT_MS     300000

// Backend WebSocket endpoint (NEVER store GEMINI_API_KEY in firmware!)
#ifndef SOCIO_BACKEND_WS_URL
#define SOCIO_BACKEND_WS_URL      "wss://YOUR_BACKEND_HOST/ws/live?kind=waveshare_esp32s3&deviceId=waveshare_01"
#endif

// Device authentication secret (set via CMake -DSOCIO_DEVICE_SHARED_SECRET=\"...\" or NVS; never commit a real secret!)
#ifndef SOCIO_DEVICE_SHARED_SECRET
#define SOCIO_DEVICE_SHARED_SECRET ""
#endif

#ifndef SOCIO_WIFI_SSID
#define SOCIO_WIFI_SSID           "YOUR_WIFI_SSID"
#endif

#ifndef SOCIO_WIFI_PASS
#define SOCIO_WIFI_PASS           "YOUR_WIFI_PASSWORD"
#endif
