#include "socio_ws.h"
#include "../../main/socio_config.h"
#include "../audio/socio_audio.h"
#include "esp_log.h"
#include "esp_websocket_client.h"
#include "esp_wifi.h"
#include <stdio.h>
#include <string.h>

static const char *TAG = "SOCIO_NET";
static esp_websocket_client_handle_t ws_client = NULL;
static socio_runtime_t *g_rt = NULL;

static void ws_event_handler(void *arg, esp_event_base_t base, int32_t event_id, void *event_data) {
    esp_websocket_event_data_t *data = (esp_websocket_event_data_t *)event_data;
    switch (event_id) {
        case WEBSOCKET_EVENT_CONNECTED:
            ESP_LOGI(TAG, "Connected to SOCIO backend /ws/live");
            if (g_rt) {
                g_rt->ws_connected = true;
                socio_state_transition(g_rt, SOCIO_STATE_IDLE, 0);
            }
            break;
        case WEBSOCKET_EVENT_DISCONNECTED:
            ESP_LOGW(TAG, "Disconnected from SOCIO backend");
            if (g_rt) {
                g_rt->ws_connected = false;
                socio_state_transition(
                    g_rt,
                    g_rt->wifi_connected ? SOCIO_STATE_RECONNECTING : SOCIO_STATE_OFFLINE,
                    0
                );
            }
            break;
        case WEBSOCKET_EVENT_DATA:
            if (data && data->data_ptr && data->data_len > 0) {
                if (strstr(data->data_ptr, "\"interrupted\"")) {
                    socio_audio_flush_output();
                    if (g_rt) socio_state_handle_barge_in(g_rt, 0);
                }
                // Decode base64 24kHz PCM chunks from JSON {"type":"audio","data":"..."}
                // and forward to socio_audio_play_pcm24k(..., &g_rt->mouth_rms)
            }
            break;
        default:
            break;
    }
}

void socio_network_start(socio_runtime_t *rt) {
    g_rt = rt;
    esp_websocket_client_config_t ws_cfg = {
        .uri = SOCIO_BACKEND_WS_URL,
        .reconnect_timeout_ms = 3000,
        .network_timeout_ms = 8000,
    };
    ws_client = esp_websocket_client_init(&ws_cfg);
    esp_websocket_register_events(ws_client, WEBSOCKET_EVENT_ANY, ws_event_handler, NULL);
    esp_websocket_client_start(ws_client);
}

bool socio_ws_send_audio_b64(const char *b64_pcm) {
    if (!ws_client || !esp_websocket_client_is_connected(ws_client)) return false;
    // Stream 16kHz PCM frame wrapped in JSON {"audio":"..."}
    char buf[4096];
    int len = snprintf(buf, sizeof(buf), "{\"audio\":\"%s\"}", b64_pcm);
    if (len <= 0 || len >= (int)sizeof(buf)) return false;
    return esp_websocket_client_send_text(ws_client, buf, len, portMAX_DELAY) >= 0;
}
