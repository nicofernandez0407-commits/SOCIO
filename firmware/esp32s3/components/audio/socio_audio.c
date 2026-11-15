#include "socio_audio.h"
#include "../../main/socio_config.h"
#include "driver/gpio.h"
#include "driver/i2s_std.h"
#include "esp_log.h"
#include <math.h>

static const char *TAG = "SOCIO_AUDIO";
static i2s_chan_handle_t tx_handle = NULL;
static i2s_chan_handle_t rx_handle = NULL;

esp_err_t socio_audio_init(void) {
    // Enable speaker power amplifier (GPIO 46)
    gpio_config_t pa_cfg = {
        .pin_bit_mask = (1ULL << PIN_PA_CTRL),
        .mode = GPIO_MODE_OUTPUT,
    };
    gpio_config(&pa_cfg);
    gpio_set_level(PIN_PA_CTRL, 1);

    i2s_chan_config_t chan_cfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
    chan_cfg.auto_clear = true;
    ESP_ERROR_CHECK(i2s_new_channel(&chan_cfg, &tx_handle, &rx_handle));

    // Configure full-duplex I2S pins matching Waveshare 1.75C ES8311 / ES7210
    i2s_std_config_t std_cfg = {
        .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(SOCIO_SPK_SAMPLE_RATE),
        .slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO),
        .gpio_cfg = {
            .mclk = PIN_I2S_MCLK,
            .bclk = PIN_I2S_SCLK,
            .ws = PIN_I2S_LRCK,
            .dout = PIN_I2S_DOUT,
            .din = PIN_I2S_DSIN,
            .invert_flags = { .mclk_inv = false, .bclk_inv = false, .ws_inv = false },
        },
    };
    ESP_ERROR_CHECK(i2s_channel_init_std_mode(tx_handle, &std_cfg));
    ESP_ERROR_CHECK(i2s_channel_init_std_mode(rx_handle, &std_cfg));
    ESP_ERROR_CHECK(i2s_channel_enable(tx_handle));
    ESP_ERROR_CHECK(i2s_channel_enable(rx_handle));

    ESP_LOGI(TAG, "I2S audio subsystem ready (ES8311 + ES7210)");
    return ESP_OK;
}

float socio_audio_compute_rms_int16(const int16_t *samples, size_t count) {
    if (!samples || count == 0) return 0.0f;
    double sum_sq = 0.0;
    for (size_t i = 0; i < count; i++) {
        double norm = (double)samples[i] / 32768.0;
        sum_sq += norm * norm;
    }
    float rms = (float)sqrt(sum_sq / (double)count) * 3.8f;
    return rms > 1.0f ? 1.0f : rms;
}

esp_err_t socio_audio_play_pcm24k(const int16_t *samples, size_t sample_count, float *out_rms) {
    if (!tx_handle || !samples || sample_count == 0) return ESP_ERR_INVALID_STATE;
    if (out_rms) {
        *out_rms = socio_audio_compute_rms_int16(samples, sample_count);
    }
    size_t bytes_written = 0;
    return i2s_channel_write(tx_handle, samples, sample_count * sizeof(int16_t), &bytes_written, portMAX_DELAY);
}

void socio_audio_flush_output(void) {
    if (tx_handle) {
        i2s_channel_disable(tx_handle);
        i2s_channel_enable(tx_handle);
    }
}

esp_err_t socio_audio_read_mic16k(int16_t *out_samples, size_t max_samples, size_t *samples_read) {
    if (!rx_handle || !out_samples) return ESP_ERR_INVALID_STATE;
    size_t bytes_read = 0;
    esp_err_t err = i2s_channel_read(rx_handle, out_samples, max_samples * sizeof(int16_t), &bytes_read, 50);
    if (samples_read) *samples_read = bytes_read / sizeof(int16_t);
    return err;
}
