#include "socio_wakeword.h"

#include <stdlib.h>
#include <string.h>

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_log.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"

#include "esp_afe_sr_models.h"
#include "esp_wn_iface.h"
#include "esp_wn_models.h"
#include "model_path.h"

#include "socio_audio.h"

static const char *TAG = "SOCIO_WAKE";

static socio_runtime_t *s_rt = NULL;
static const esp_afe_sr_iface_t *s_afe = NULL;
static esp_afe_sr_data_t *s_afe_data = NULL;

static inline uint32_t now_ms(void) {
    return (uint32_t)(esp_timer_get_time() / 1000ULL);
}

/** Solo escuchamos la palabra cuando SOCIO está libre (no escuchando ni hablando). */
static bool wake_allowed(const socio_runtime_t *rt) {
    if (!rt || !rt->ws_connected) return false;
    switch (rt->state) {
        case SOCIO_STATE_LISTENING:
        case SOCIO_STATE_SPEAKING:
        case SOCIO_STATE_THINKING:
        case SOCIO_STATE_OFFLINE:
        case SOCIO_STATE_RECONNECTING:
        case SOCIO_STATE_ERROR:
            return false;
        default:
            return true;
    }
}

static void feed_task(void *arg) {
    (void)arg;
    const int chunk = s_afe->get_feed_chunksize(s_afe_data);
    const int channels = s_afe->get_feed_channel_num(s_afe_data); // 1 (formato "M")
    int16_t *buf = heap_caps_malloc((size_t)chunk * channels * sizeof(int16_t), MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
    if (!buf) {
        ESP_LOGE(TAG, "Sin memoria para el buffer del micro");
        vTaskDelete(NULL);
        return;
    }
    while (1) {
        if (!wake_allowed(s_rt)) {
            vTaskDelay(pdMS_TO_TICKS(40));
            continue;
        }
        size_t filled = 0;
        while (filled < (size_t)chunk) {
            size_t got = 0;
            if (socio_audio_read_mic16k(buf + filled, (size_t)chunk - filled, &got) != ESP_OK || got == 0) {
                vTaskDelay(pdMS_TO_TICKS(5));
                continue;
            }
            filled += got;
        }
        s_afe->feed(s_afe_data, buf);
    }
}

static void detect_task(void *arg) {
    (void)arg;
    uint32_t last_wake = 0;
    while (1) {
        afe_fetch_result_t *res = s_afe->fetch(s_afe_data);
        if (!res || res->ret_value == ESP_FAIL) {
            vTaskDelay(pdMS_TO_TICKS(10));
            continue;
        }
        if (res->wakeup_state == WAKENET_DETECTED) {
            uint32_t t = now_ms();
            if (t - last_wake > 1500U && wake_allowed(s_rt)) {
                last_wake = t;
                ESP_LOGI(TAG, "Palabra de activación detectada → escuchando");
                socio_state_handle_touch(s_rt, t);
            }
        }
    }
}

esp_err_t socio_wakeword_start(socio_runtime_t *rt) {
    s_rt = rt;
    srmodel_list_t *models = esp_srmodel_init("model");
    if (!models) {
        ESP_LOGW(TAG, "No hay modelos de voz en la partición 'model'; palabra de activación desactivada");
        return ESP_ERR_NOT_FOUND;
    }
    char *wn_name = esp_srmodel_filter(models, ESP_WN_PREFIX, NULL);
    if (!wn_name) {
        ESP_LOGW(TAG, "Ningún modelo WakeNet cargado (revisa menuconfig)");
        return ESP_ERR_NOT_FOUND;
    }

    afe_config_t *cfg = afe_config_init("M", models, AFE_TYPE_SR, AFE_MODE_LOW_COST);
    if (!cfg) return ESP_FAIL;
    cfg->aec_init = false;          // sin canal de referencia del altavoz
    cfg->se_init = false;           // un solo micro: sin beamforming
    cfg->vad_init = false;
    cfg->wakenet_init = true;
    cfg->wakenet_model_name = wn_name;
    cfg->afe_perferred_core = 0;
    cfg->memory_alloc_mode = AFE_MEMORY_ALLOC_MORE_PSRAM;

    s_afe = esp_afe_handle_from_config(cfg);
    s_afe_data = s_afe ? s_afe->create_from_config(cfg) : NULL;
    afe_config_free(cfg);
    if (!s_afe_data) {
        ESP_LOGE(TAG, "No se pudo crear el AFE de ESP-SR");
        return ESP_FAIL;
    }

    ESP_LOGI(TAG, "Palabra de activación lista (modelo %s)", wn_name);
    xTaskCreatePinnedToCore(feed_task, "socio_wake_feed", 4096, NULL, 5, NULL, 0);
    xTaskCreatePinnedToCore(detect_task, "socio_wake_det", 4096, NULL, 5, NULL, 1);
    return ESP_OK;
}
