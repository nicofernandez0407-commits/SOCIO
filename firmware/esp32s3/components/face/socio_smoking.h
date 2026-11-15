#pragma once
#include <stdbool.h>
#include <stdint.h>
#include "../../main/app_state.h"

#define SOCIO_SMOKE_MAX_PARTICLES 16

typedef enum {
    SMOKE_PHASE_RESTING = 0,
    SMOKE_PHASE_APPEARING,
    SMOKE_PHASE_INHALING,
    SMOKE_PHASE_PAUSING,
    SMOKE_PHASE_EXHALING,
    SMOKE_PHASE_INTER_PUFF,
    SMOKE_PHASE_DISAPPEARING
} socio_smoking_phase_t;

typedef struct {
    bool active;
    float x;
    float y;
    float start_y;
    float rise_distance;
    float vx;
    float vy;
    float radius;
    float initial_radius;
    float max_radius;
    float opacity;
    float peak_opacity;
    float age_s;
    float max_life_s;
    float turb_phase;
    float turb_freq;
    float turb_amp;
} socio_smoke_particle_t;

typedef struct {
    uint32_t min_interval_ms;
    uint32_t max_interval_ms;
    uint32_t min_seq_ms;
    uint32_t max_seq_ms;
    uint8_t min_puffs;
    uint8_t max_puffs;
    float ember_intensity;
    float smoke_density;
    float smoke_speed;
    float smoke_size;
    float smoke_opacity;
    uint32_t disappear_ms;
    bool enabled;
} socio_smoking_config_t;

typedef struct {
    socio_smoking_phase_t phase;
    uint32_t phase_elapsed_ms;
    uint32_t phase_duration_ms;
    uint32_t next_schedule_ms;
    uint8_t total_puffs;
    uint8_t current_puff;
    uint8_t last_puff_count;
    int8_t side; // +1 right corner, -1 left corner
    bool fast_clear;

    float slide_progress;
    float inhale_tilt_deg;
    float ember_thermal;
    float ember_intensity;
    float random_pulse_curr;
    float random_pulse_target;
    float random_sample_timer_s;
    float eye_relax;
    float mouth_exhale_open;

    float emit_accum;
    float puff_drift_bias;
    uint32_t rng_state;
    socio_smoke_particle_t particles[SOCIO_SMOKE_MAX_PARTICLES];
} socio_smoking_state_t;

void socio_smoking_config_defaults(socio_smoking_config_t *cfg);
void socio_smoking_init(socio_smoking_state_t *st, uint32_t now_ms);
void socio_smoking_interrupt(socio_smoking_state_t *st);
void socio_smoking_abort_on_touch(socio_smoking_state_t *st);
void socio_smoking_tick(
    socio_smoking_state_t *st,
    const socio_smoking_config_t *cfg,
    const socio_runtime_t *rt,
    float mouth_exhale_x,
    float mouth_exhale_y,
    uint32_t now_ms,
    float dt_s
);
