#include "socio_ws.h"
#include "../../main/socio_config.h"
#include "../audio/socio_audio.h"
#include "cJSON.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_websocket_client.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "mbedtls/base64.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *TAG = "SOCIO_NET";
static esp_websocket_client_handle_t ws_client = NULL;
static socio_runtime_t *g_rt = NULL;
static char g_ws_headers[320];

// Fragmentation reassembly buffer (up to 64 KB PCM JSON chunk)
#define WS_RX_BUF_SIZE 65536
static char g_ws_rx_buf[WS_RX_BUF_SIZE];
static size_t g_ws_rx_len = 0;

// Recent executionId dedup ring (prevents double-execution of character_action)
#define EXEC_DEDUP_RING 8
static char g_seen_exec_ids[EXEC_DEDUP_RING][64];
static uint8_t g_seen_exec_head = 0;

static uint32_t wifi_retry_backoff_ms = 1000;
static int16_t g_pcm_decode_buf[16384];

static uint32_t now_ms(void) {
    return (uint32_t)(esp_timer_get_time() / 1000ULL);
}

static bool secret_is_valid(const char *secret) {
    if (!secret || secret[0] == '\0') return false;
    if (strcmp(secret, "CHANGE_ME_FOR_PRODUCTION") == 0) return false;
    return true;
}

static bool has_seen_execution(const char *exec_id) {
    if (!exec_id || exec_id[0] == '\0') return false;
    for (int i = 0; i < EXEC_DEDUP_RING; i++) {
        if (strcmp(g_seen_exec_ids[i], exec_id) == 0) return true;
    }
    snprintf(g_seen_exec_ids[g_seen_exec_head], sizeof(g_seen_exec_ids[0]), "%s", exec_id);
    g_seen_exec_head = (uint8_t)((g_seen_exec_head + 1U) % EXEC_DEDUP_RING);
    return false;
}

static socio_expression_t map_expression_str(const char *s) {
    if (!s) return SOCIO_EXPR_NORMAL;
    if (strcmp(s, "vacilon") == 0) return SOCIO_EXPR_VACILON;
    if (strcmp(s, "juicio") == 0) return SOCIO_EXPR_JUICIO;
    if (strcmp(s, "riendo") == 0) return SOCIO_EXPR_RIENDO;
    if (strcmp(s, "sorprendido") == 0) return SOCIO_EXPR_SORPRENDIDO;
    if (strcmp(s, "durmiendo") == 0) return SOCIO_EXPR_DURMIENDO;
    if (strcmp(s, "pensando") == 0) return SOCIO_EXPR_PENSANDO;
    if (strcmp(s, "enfadado") == 0) return SOCIO_EXPR_ENFADADO;
    if (strcmp(s, "empatico") == 0) return SOCIO_EXPR_EMPATICO;
    if (strcmp(s, "escuchando") == 0) return SOCIO_EXPR_ESCUCHANDO;
    if (strcmp(s, "guinando") == 0) return SOCIO_EXPR_GUINANDO;
    if (strcmp(s, "celebrando") == 0) return SOCIO_EXPR_CELEBRANDO;
    if (strcmp(s, "desconfiado") == 0) return SOCIO_EXPR_DESCONFIADO;
    return SOCIO_EXPR_NORMAL;
}

static socio_state_t map_behavior_state_str(const char *s) {
    if (!s) return SOCIO_STATE_IDLE;
    if (strcmp(s, "SMOKING") == 0) return SOCIO_STATE_SMOKING;
    if (strcmp(s, "DRINKING") == 0) return SOCIO_STATE_DRINKING;
    if (strcmp(s, "COFFEE") == 0) return SOCIO_STATE_COFFEE;
    if (strcmp(s, "LAUGHING") == 0) return SOCIO_STATE_LAUGHING;
    if (strcmp(s, "CELEBRATING") == 0) return SOCIO_STATE_CELEBRATING;
    if (strcmp(s, "SLEEPING") == 0) return SOCIO_STATE_SLEEPING;
    if (strcmp(s, "SURPRISED") == 0) return SOCIO_STATE_SURPRISED;
    if (strcmp(s, "TEASING") == 0) return SOCIO_STATE_TEASING;
    if (strcmp(s, "IDLE_ANIMATION") == 0) return SOCIO_STATE_IDLE_ANIMATION;
    return SOCIO_STATE_IDLE;
}

static void handle_ws_json_message(const char *json_str) {
    cJSON *root = cJSON_Parse(json_str);
    if (!root) return;

    cJSON *type_item = cJSON_GetObjectItemCaseSensitive(root, "type");
    const char *type = cJSON_IsString(type_item) ? type_item->valuestring : "";

    if (strcmp(type, "audio") == 0) {
        cJSON *data_item = cJSON_GetObjectItemCaseSensitive(root, "data");
        if (cJSON_IsString(data_item) && data_item->valuestring) {
            size_t b64_len = strlen(data_item->valuestring);
            size_t out_bytes = 0;
            if (mbedtls_base64_decode(
                    (unsigned char *)g_pcm_decode_buf,
                    sizeof(g_pcm_decode_buf),
                    &out_bytes,
                    (const unsigned char *)data_item->valuestring,
                    b64_len) == 0 && out_bytes >= 2) {
                size_t sample_count = out_bytes / sizeof(int16_t);
                float rms = 0.0f;
                if (g_rt) {
                    socio_state_transition(g_rt, SOCIO_STATE_SPEAKING, now_ms());
                }
                socio_audio_play_pcm24k(g_pcm_decode_buf, sample_count, &rms);
                if (g_rt) {
                    g_rt->mouth_rms = rms;
                }
            }
        }
    } else if (strcmp(type, "face_state") == 0 && g_rt) {
        cJSON *expr_item = cJSON_GetObjectItemCaseSensitive(root, "expression");
        if (cJSON_IsString(expr_item)) {
            g_rt->expression = map_expression_str(expr_item->valuestring);
        }
        cJSON *serious_item = cJSON_GetObjectItemCaseSensitive(root, "seriousMode");
        if (cJSON_IsBool(serious_item)) {
            g_rt->serious_mode = cJSON_IsTrue(serious_item);
            if (g_rt->serious_mode) g_rt->prop = SOCIO_PROP_NONE;
        }
    } else if (strcmp(type, "character_action") == 0 && g_rt) {
        cJSON *action = cJSON_GetObjectItemCaseSensitive(root, "action");
        if (cJSON_IsObject(action)) {
            cJSON *exec_item = cJSON_GetObjectItemCaseSensitive(action, "executionId");
            const char *exec_id = cJSON_IsString(exec_item) ? exec_item->valuestring : "";
            if (!has_seen_execution(exec_id)) {
                cJSON *beh_item = cJSON_GetObjectItemCaseSensitive(action, "behaviorState");
                socio_state_t next_s = map_behavior_state_str(
                    cJSON_IsString(beh_item) ? beh_item->valuestring : NULL
                );
                socio_state_transition(g_rt, next_s, now_ms());
            }
        }
    } else if (strcmp(type, "interrupted") == 0) {
        socio_audio_flush_output();
        if (g_rt) socio_state_handle_barge_in(g_rt, now_ms());
    } else if (strcmp(type, "turn_complete") == 0 && g_rt) {
        g_rt->mouth_rms = 0.0f;
        socio_state_transition(g_rt, SOCIO_STATE_IDLE, now_ms());
    }

    cJSON_Delete(root);
}

static void ws_event_handler(void *arg, esp_event_base_t base, int32_t event_id, void *event_data) {
    (void)arg;
    (void)base;
    esp_websocket_event_data_t *data = (esp_websocket_event_data_t *)event_data;
    switch (event_id) {
        case WEBSOCKET_EVENT_CONNECTED:
            ESP_LOGI(TAG, "Authenticated connection established to SOCIO /ws/live");
            g_ws_rx_len = 0;
            if (g_rt) {
                g_rt->ws_connected = true;
                socio_state_transition(g_rt, SOCIO_STATE_IDLE, now_ms());
            }
            break;
        case WEBSOCKET_EVENT_DISCONNECTED:
            ESP_LOGW(TAG, "Disconnected from SOCIO backend");
            g_ws_rx_len = 0;
            if (g_rt) {
                g_rt->ws_connected = false;
                g_rt->mouth_rms = 0.0f;
                socio_state_transition(
                    g_rt,
                    g_rt->wifi_connected ? SOCIO_STATE_RECONNECTING : SOCIO_STATE_OFFLINE,
                    now_ms()
                );
            }
            break;
        case WEBSOCKET_EVENT_DATA:
            if (data && data->data_ptr && data->data_len > 0 &&
                (data->op_code == 0x01 || data->op_code == 0x00)) {
                if (data->payload_offset == 0) {
                    g_ws_rx_len = 0;
                }
                if (g_ws_rx_len + (size_t)data->data_len < WS_RX_BUF_SIZE - 1) {
                    memcpy(g_ws_rx_buf + g_ws_rx_len, data->data_ptr, (size_t)data->data_len);
                    g_ws_rx_len += (size_t)data->data_len;
                    g_ws_rx_buf[g_ws_rx_len] = '\0';

                    bool frame_done = ((size_t)data->payload_offset + (size_t)data->data_len >= (size_t)data->payload_len);
                    if (frame_done && data->fin) {
                        handle_ws_json_message(g_ws_rx_buf);
                        g_ws_rx_len = 0;
                    }
                } else {
                    ESP_LOGW(TAG, "WS frame exceeded %d byte buffer, resetting", WS_RX_BUF_SIZE);
                    g_ws_rx_len = 0;
                }
            }
            break;
        default:
            break;
    }
}

static void wifi_event_handler(void *arg, esp_event_base_t event_base, int32_t event_id, void *event_data) {
    (void)arg;
    (void)event_data;
    if (event_base == WIFI_EVENT && event_id == WIFI_EVENT_STA_START) {
        esp_wifi_connect();
    } else if (event_base == WIFI_EVENT && event_id == WIFI_EVENT_STA_DISCONNECTED) {
        if (g_rt) {
            g_rt->wifi_connected = false;
            g_rt->ws_connected = false;
            socio_state_transition(g_rt, SOCIO_STATE_OFFLINE, now_ms());
        }
        vTaskDelay(pdMS_TO_TICKS(wifi_retry_backoff_ms));
        if (wifi_retry_backoff_ms < 15000) wifi_retry_backoff_ms *= 2;
        esp_wifi_connect();
    } else if (event_base == IP_EVENT && event_id == IP_EVENT_STA_GOT_IP) {
        wifi_retry_backoff_ms = 1000;
        if (g_rt) {
            g_rt->wifi_connected = true;
            socio_state_transition(g_rt, SOCIO_STATE_RECONNECTING, now_ms());
        }
        if (ws_client) {
            esp_websocket_client_start(ws_client);
        }
    }
}

static void socio_ws_mic_tx_task(void *arg) {
    (void)arg;
    int16_t mic16k[320]; // 20ms @ 16kHz
    char b64_buf[1024];
    uint32_t last_ping_ms = 0;

    while (1) {
        uint32_t t_now = now_ms();
        if (ws_client && esp_websocket_client_is_connected(ws_client)) {
            if ((t_now - last_ping_ms) >= 20000U) {
                const char *ping_msg = "{\"type\":\"ping\"}";
                esp_websocket_client_send_text(ws_client, ping_msg, strlen(ping_msg), pdMS_TO_TICKS(500));
                last_ping_ms = t_now;
            }

            if (g_rt && g_rt->state == SOCIO_STATE_LISTENING) {
                size_t read_samples = 0;
                if (socio_audio_read_mic16k(mic16k, 320, &read_samples) == ESP_OK && read_samples > 0) {
                    size_t b64_out_len = 0;
                    if (mbedtls_base64_encode(
                            (unsigned char *)b64_buf,
                            sizeof(b64_buf) - 1,
                            &b64_out_len,
                            (const unsigned char *)mic16k,
                            read_samples * sizeof(int16_t)) == 0) {
                        b64_buf[b64_out_len] = '\0';
                        socio_ws_send_audio_b64(b64_buf);
                    }
                }
                vTaskDelay(pdMS_TO_TICKS(20));
                continue;
            }
        }
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}

void socio_network_start(socio_runtime_t *rt) {
    g_rt = rt;

    if (!secret_is_valid(SOCIO_DEVICE_SHARED_SECRET)) {
        ESP_LOGE(TAG, "SOCIO_DEVICE_SHARED_SECRET no configurado o inválido; bloqueando conexión WS insegura.");
        if (g_rt) socio_state_transition(g_rt, SOCIO_STATE_ERROR, now_ms());
        return;
    }

    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();

    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&cfg));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, &wifi_event_handler, NULL));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, &wifi_event_handler, NULL));

    wifi_config_t wifi_cfg = {0};
    snprintf((char *)wifi_cfg.sta.ssid, sizeof(wifi_cfg.sta.ssid), "%s", SOCIO_WIFI_SSID);
    snprintf((char *)wifi_cfg.sta.password, sizeof(wifi_cfg.sta.password), "%s", SOCIO_WIFI_PASS);
    wifi_cfg.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;

    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &wifi_cfg));
    ESP_ERROR_CHECK(esp_wifi_start());

    // Pass shared device secret exclusively via HTTP header (never in URL or logs)
    snprintf(g_ws_headers, sizeof(g_ws_headers), "x-socio-device-secret: %s\r\n", SOCIO_DEVICE_SHARED_SECRET);

    esp_websocket_client_config_t ws_cfg = {
        .uri = SOCIO_BACKEND_WS_URL,
        .headers = g_ws_headers,
        .reconnect_timeout_ms = 3000,
        .network_timeout_ms = 8000,
    };
    ws_client = esp_websocket_client_init(&ws_cfg);
    esp_websocket_register_events(ws_client, WEBSOCKET_EVENT_ANY, ws_event_handler, NULL);

    xTaskCreatePinnedToCore(socio_ws_mic_tx_task, "socio_mic_tx", 4096, NULL, 3, NULL, 0);
}

bool socio_ws_send_audio_b64(const char *b64_pcm) {
    if (!ws_client || !esp_websocket_client_is_connected(ws_client) || !b64_pcm) return false;
    char buf[4096];
    int len = snprintf(buf, sizeof(buf), "{\"audio\":\"%s\"}", b64_pcm);
    if (len <= 0 || len >= (int)sizeof(buf)) return false;
    return esp_websocket_client_send_text(ws_client, buf, len, pdMS_TO_TICKS(500)) >= 0;
}
