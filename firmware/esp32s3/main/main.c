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
#include "socio_wakeword.h"

static const char *TAG = "SOCIO_MAIN";
static socio_runtime_t g_runtime;

static void face_render_task(void *arg) {
    (void)arg;
    socio_state_t prev_state = g_runtime.state;
    while (1) {
        uint32_t now_ms = (uint32_t)(esp_timer_get_time() / 1000ULL);
        socio_face_poll_touch(&g_runtime, now_ms);
        socio_state_tick(&g_runtime, now_ms);

        if (g_runtime.state != prev_state) {
            if (g_runtime.state == SOCIO_STATE_REST_MODE) {
                socio_face_set_brightness(28);
            } else if (g_runtime.state == SOCIO_STATE_SLEEPING) {
                socio_face_set_brightness(58);
            } else {
                socio_face_set_brightness(100);
            }
            prev_state = g_runtime.state;
        }

        socio_face_render(&g_runtime, now_ms);

        // Adaptive frame rate: ~30 FPS active, 10 FPS power-saving when sleeping/rest/offline
        uint32_t frame_delay_ms = g_runtime.low_power_mode ? 100 : 33;
        vTaskDelay(pdMS_TO_TICKS(frame_delay_ms));
    }
}

void app_main(void) {
    esp_err_t nvs_err = nvs_flash_init();
    if (nvs_err == ESP_ERR_NVS_NO_FREE_PAGES || nvs_err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        nvs_err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(nvs_err);

    socio_state_init(&g_runtime);
    socio_face_init();

    esp_err_t audio_err = socio_audio_init();
    if (audio_err != ESP_OK) {
        ESP_LOGW(TAG, "Audio subsystem init warning (%s), continuing face-only", esp_err_to_name(audio_err));
    }

    // Start Wi-Fi STA + authenticated WebSocket bridge (no API keys stored on ESP32)
    socio_network_start(&g_runtime);

    // Palabra de activación sin internet: despierta a SOCIO sin tocar la pantalla
    if (audio_err == ESP_OK && socio_wakeword_start(&g_runtime) != ESP_OK) {
        ESP_LOGW(TAG, "Palabra de activación no disponible; sigue funcionando al tocar la pantalla");
    }

    xTaskCreatePinnedToCore(face_render_task, "socio_face", 6144, NULL, 4, NULL, 1);
    ESP_LOGI(TAG, "SOCIO Waveshare ESP32-S3-Touch-AMOLED-1.75C boot complete");
}
