#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "nvs_flash.h"

#include "socio_config.h"
#include "app_state.h"
#include "socio_face.h"
#include "socio_audio.h"
#include "socio_ws.h"

static const char *TAG = "SOCIO_MAIN";
static socio_runtime_t g_runtime;

static void face_render_task(void *arg) {
    while (1) {
        uint32_t now_ms = (uint32_t)(esp_timer_get_time() / 1000ULL);
        socio_state_tick(&g_runtime, now_ms);
        socio_face_render(&g_runtime, now_ms);

        // Adaptive frame rate: ~30 FPS active, 10 FPS power-saving when sleeping/offline
        uint32_t frame_delay_ms = g_runtime.low_power_mode ? 100 : 33;
        vTaskDelay(pdMS_TO_TICKS(frame_delay_ms));
    }
}

void app_main(void) {
    ESP_ERROR_CHECK(nvs_flash_init());
    socio_state_init(&g_runtime);
    socio_face_init();
    ESP_ERROR_CHECK(socio_audio_init());

    // Start Wi-Fi STA + WebSocket bridge to SOCIO backend (no API keys stored on ESP32)
    socio_network_start(&g_runtime);

    xTaskCreatePinnedToCore(face_render_task, "socio_face", 6144, NULL, 4, NULL, 1);
    ESP_LOGI(TAG, "SOCIO Waveshare ESP32-S3-Touch-AMOLED-1.75C boot complete");
}
