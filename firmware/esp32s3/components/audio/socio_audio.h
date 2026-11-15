#pragma once
#include <stddef.h>
#include <stdint.h>
#include "esp_err.h"

esp_err_t socio_audio_init(void);
float socio_audio_compute_rms_int16(const int16_t *samples, size_t count);
esp_err_t socio_audio_play_pcm24k(const int16_t *samples, size_t sample_count, float *out_rms);
void socio_audio_flush_output(void);
esp_err_t socio_audio_read_mic16k(int16_t *out_samples, size_t max_samples, size_t *samples_read);
