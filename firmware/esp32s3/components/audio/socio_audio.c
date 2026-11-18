#include "socio_audio.h"
#include "../../main/socio_config.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/i2s_std.h"
#include "esp_log.h"
#include <math.h>
#include <string.h>

static const char *TAG = "SOCIO_AUDIO";
static i2s_chan_handle_t tx_handle = NULL;
static i2s_chan_handle_t rx_handle = NULL;

#define ES8311_I2C_ADDR 0x18
#define ES7210_I2C_ADDR 0x40
#define MIC_RAW_24K_CHUNK 720 // 30ms @ 24kHz -> resamples cleanly 3:2 into 480 samples @ 16kHz

static void codec_try_i2c_init(void) {
    // Shared I2C probe for ES8311 DAC (0x18) + ES7210 ADC (0x40).
    // Full register sequences are provided by espressif/esp_codec_dev in Waveshare BSP.
    i2c_master_bus_handle_t bus_handle = NULL;
    i2c_master_bus_config_t bus_cfg = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = PIN_I2C_SDA,
        .scl_io_num = PIN_I2C_SCL,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    if (i2c_new_master_bus(&bus_cfg, &bus_handle) != ESP_OK) {
        ESP_LOGW(TAG, "I2C bus already claimed by BSP or unavailable; delegating codec init to BSP.");
        return;
    }

    esp_err_t dac_ok = i2c_master_probe(bus_handle, ES8311_I2C_ADDR, 30);
    esp_err_t adc_ok = i2c_master_probe(bus_handle, ES7210_I2C_ADDR, 30);
    ESP_LOGI(TAG, "Codec I2C probe ES8311=%s ES7210=%s",
             dac_ok == ESP_OK ? "OK" : "NACK",
             adc_ok == ESP_OK ? "OK" : "NACK");

    i2c_del_master_bus(bus_handle);
}

esp_err_t socio_audio_init(void) {
    // Enable speaker power amplifier (GPIO 46)
    gpio_config_t pa_cfg = {
        .pin_bit_mask = (1ULL << PIN_PA_CTRL),
        .mode = GPIO_MODE_OUTPUT,
    };
    esp_err_t err = gpio_config(&pa_cfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "PA GPIO config failed: %s", esp_err_to_name(err));
        return err;
    }
    gpio_set_level(PIN_PA_CTRL, 1);

    codec_try_i2c_init();

    i2s_chan_config_t chan_cfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
    chan_cfg.auto_clear = true;
    err = i2s_new_channel(&chan_cfg, &tx_handle, &rx_handle);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "i2s_new_channel failed: %s", esp_err_to_name(err));
        return err;
    }

    // Shared 24kHz full-duplex I2S clock matching Gemini Live output (24kHz);
    // RX path downsamples 24kHz -> 16kHz (exact 3:2 ratio) before WS uplink.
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

    err = i2s_channel_init_std_mode(tx_handle, &std_cfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "i2s tx init failed: %s", esp_err_to_name(err));
        i2s_del_channel(tx_handle);
        i2s_del_channel(rx_handle);
        tx_handle = NULL;
        rx_handle = NULL;
        return err;
    }

    err = i2s_channel_init_std_mode(rx_handle, &std_cfg);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "i2s rx init failed: %s", esp_err_to_name(err));
        i2s_del_channel(tx_handle);
        i2s_del_channel(rx_handle);
        tx_handle = NULL;
        rx_handle = NULL;
        return err;
    }

    err = i2s_channel_enable(tx_handle);
    if (err != ESP_OK) return err;
    err = i2s_channel_enable(rx_handle);
    if (err != ESP_OK) return err;

    ESP_LOGI(TAG, "I2S audio subsystem ready (TX 24kHz / RX 24kHz->16kHz resampler)");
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
    return i2s_channel_write(tx_handle, samples, sample_count * sizeof(int16_t), &bytes_written, pdMS_TO_TICKS(500));
}

void socio_audio_flush_output(void) {
    if (tx_handle) {
        i2s_channel_disable(tx_handle);
        i2s_channel_enable(tx_handle);
    }
}

esp_err_t socio_audio_read_mic16k(int16_t *out_samples, size_t max_samples, size_t *samples_read) {
    if (!rx_handle || !out_samples || max_samples == 0) return ESP_ERR_INVALID_STATE;

    // 24kHz -> 16kHz linear 3:2 decimator (zero heap alloc)
    int16_t raw24k[MIC_RAW_24K_CHUNK];
    size_t want_24k = (max_samples * 3U) / 2U;
    if (want_24k > MIC_RAW_24K_CHUNK) want_24k = MIC_RAW_24K_CHUNK;
    want_24k -= (want_24k % 3U);
    if (want_24k == 0) {
        if (samples_read) *samples_read = 0;
        return ESP_OK;
    }

    size_t bytes_read = 0;
    esp_err_t err = i2s_channel_read(rx_handle, raw24k, want_24k * sizeof(int16_t), &bytes_read, pdMS_TO_TICKS(50));
    if (err != ESP_OK && err != ESP_ERR_TIMEOUT) {
        if (samples_read) *samples_read = 0;
        return err;
    }

    size_t n24 = bytes_read / sizeof(int16_t);
    size_t out_idx = 0;
    for (size_t i = 0; i + 2 < n24 && out_idx + 1 < max_samples; i += 3) {
        // out[0] = raw[i], out[1] = 0.5*raw[i+1] + 0.5*raw[i+2] (midpoint phase = 1.5/24k = 1/16k)
        out_samples[out_idx++] = raw24k[i];
        int32_t interp = ((int32_t)raw24k[i + 1] + (int32_t)raw24k[i + 2]) / 2;
        out_samples[out_idx++] = (int16_t)interp;
    }

    if (samples_read) *samples_read = out_idx;
    return ESP_OK;
}
