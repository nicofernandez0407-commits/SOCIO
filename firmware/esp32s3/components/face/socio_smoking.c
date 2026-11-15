#include "socio_smoking.h"
#include <math.h>
#include <string.h>

static uint32_t fast_rand(uint32_t *state) {
    uint32_t x = *state ? *state : 0xA5A5F123u;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *state = x;
    return x;
}

static float rand_01(uint32_t *state) {
    return (float)(fast_rand(state) & 0xFFFFu) / 65535.0f;
}

static float rand_range(uint32_t *state, float lo, float hi) {
    return lo + rand_01(state) * (hi - lo);
}

static float clampf(float v, float lo, float hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static float smoothstep01(float t) {
    float c = clampf(t, 0.0f, 1.0f);
    return c * c * (3.0f - 2.0f * c);
}

void socio_smoking_config_defaults(socio_smoking_config_t *cfg) {
    cfg->min_interval_ms = 90000;
    cfg->max_interval_ms = 300000;
    cfg->min_seq_ms = 12000;
    cfg->max_seq_ms = 25000;
    cfg->min_puffs = 1;
    cfg->max_puffs = 3;
    cfg->ember_intensity = 1.0f;
    cfg->smoke_density = 1.0f;
    cfg->smoke_speed = 1.0f;
    cfg->smoke_size = 1.0f;
    cfg->smoke_opacity = 0.72f;
    cfg->disappear_ms = 950;
    cfg->enabled = true;
}

static uint32_t pick_next_interval(socio_smoking_state_t *st, const socio_smoking_config_t *cfg) {
    uint32_t min_ms = cfg->min_interval_ms < 15000 ? 15000 : cfg->min_interval_ms;
    uint32_t max_ms = cfg->max_interval_ms < min_ms ? min_ms : cfg->max_interval_ms;
    return min_ms + (uint32_t)(rand_01(&st->rng_state) * (float)(max_ms - min_ms));
}

void socio_smoking_init(socio_smoking_state_t *st, uint32_t now_ms) {
    socio_smoking_config_t def;
    socio_smoking_config_defaults(&def);
    memset(st, 0, sizeof(*st));
    st->phase = SMOKE_PHASE_RESTING;
    st->side = 1;
    st->rng_state = now_ms ^ 0x5EED1234u;
    st->next_schedule_ms = now_ms + pick_next_interval(st, &def);
}

void socio_smoking_interrupt(socio_smoking_state_t *st) {
    st->total_puffs = st->current_puff;
    st->fast_clear = true;
    if (st->phase == SMOKE_PHASE_RESTING) {
        return;
    }
    if (st->phase != SMOKE_PHASE_DISAPPEARING) {
        st->phase = SMOKE_PHASE_DISAPPEARING;
        st->phase_elapsed_ms = 0;
        st->phase_duration_ms = 210;
    } else if (st->phase_duration_ms > 210) {
        st->phase_duration_ms = 210;
    }
}

void socio_smoking_abort_on_touch(socio_smoking_state_t *st) {
    st->phase = SMOKE_PHASE_RESTING;
    st->phase_elapsed_ms = 0;
    st->phase_duration_ms = 0;
    st->total_puffs = 0;
    st->current_puff = 0;
    st->fast_clear = false;
    st->slide_progress = 0.0f;
    st->inhale_tilt_deg = 0.0f;
    st->ember_thermal = 0.0f;
    st->ember_intensity = 0.0f;
    st->eye_relax = 0.0f;
    st->mouth_exhale_open = 0.0f;
    st->emit_accum = 0.0f;
    memset(st->particles, 0, sizeof(st->particles));
}

static void spawn_smoke_particle(
    socio_smoking_state_t *st,
    const socio_smoking_config_t *cfg,
    float ox,
    float oy
) {
    for (int i = 0; i < SOCIO_SMOKE_MAX_PARTICLES; i++) {
        socio_smoke_particle_t *p = &st->particles[i];
        if (!p->active) {
            float spd = clampf(cfg->smoke_speed, 0.4f, 2.0f);
            float sz = clampf(cfg->smoke_size, 0.5f, 1.8f);
            float op = clampf(cfg->smoke_opacity, 0.2f, 1.0f);
            float life = rand_range(&st->rng_state, 1.95f, 3.05f) / clampf(spd * 0.85f, 0.65f, 1.8f);
            float rise = rand_range(&st->rng_state, 76.0f, 118.0f) * powf(spd, 0.75f);
            float sy = oy + rand_range(&st->rng_state, -1.5f, 1.5f);

            p->active = true;
            p->x = ox + rand_range(&st->rng_state, -3.0f, 3.0f);
            p->y = sy;
            p->start_y = sy;
            p->rise_distance = rise;
            p->vx = st->puff_drift_bias * rand_range(&st->rng_state, 16.0f, 32.0f) * spd;
            p->vy = -(2.0f * rise) / life;
            p->initial_radius = rand_range(&st->rng_state, 3.8f, 6.8f) * sz;
            p->radius = p->initial_radius;
            p->max_radius = rand_range(&st->rng_state, 21.0f, 36.0f) * sz;
            p->opacity = 0.0f;
            p->peak_opacity = rand_range(&st->rng_state, 0.18f, 0.34f) * op;
            p->age_s = 0.0f;
            p->max_life_s = life;
            p->turb_phase = rand_range(&st->rng_state, 0.0f, 6.2831f);
            p->turb_freq = rand_range(&st->rng_state, 1.8f, 3.4f);
            p->turb_amp = rand_range(&st->rng_state, 7.0f, 15.0f);
            return;
        }
    }
}

static void start_sequence(socio_smoking_state_t *st, const socio_smoking_config_t *cfg) {
    uint8_t min_p = cfg->min_puffs < 1 ? 1 : (cfg->min_puffs > 3 ? 3 : cfg->min_puffs);
    uint8_t max_p = cfg->max_puffs < min_p ? min_p : (cfg->max_puffs > 3 ? 3 : cfg->max_puffs);

    uint8_t puffs = min_p + (uint8_t)(fast_rand(&st->rng_state) % (uint32_t)(max_p - min_p + 1));
    if (max_p > min_p && puffs == st->last_puff_count) {
        puffs = min_p + (uint8_t)((puffs - min_p + 1) % (max_p - min_p + 1));
    }

    st->last_puff_count = puffs;
    st->total_puffs = puffs;
    st->current_puff = 1;
    st->side = (rand_01(&st->rng_state) < 0.25f) ? -1 : 1;
    st->fast_clear = false;
    st->emit_accum = 0.0f;
    st->phase = SMOKE_PHASE_APPEARING;
    st->phase_elapsed_ms = 0;
    st->phase_duration_ms = (uint32_t)rand_range(&st->rng_state, 750.0f, 1050.0f);
}

static bool can_smoke_now(const socio_smoking_config_t *cfg, const socio_runtime_t *rt) {
    if (!cfg->enabled || rt->low_power_mode || !rt->wifi_connected || !rt->ws_connected) {
        return false;
    }
    if ((rt->state != SOCIO_STATE_IDLE && rt->state != SOCIO_STATE_SMOKING) || rt->mouth_rms > 0.03f) {
        return false;
    }
    return rt->expression == SOCIO_EXPR_NORMAL ||
           rt->expression == SOCIO_EXPR_VACILON ||
           rt->expression == SOCIO_EXPR_EMPATICO;
}

void socio_smoking_tick(
    socio_smoking_state_t *st,
    const socio_smoking_config_t *cfg,
    const socio_runtime_t *rt,
    float mouth_exhale_x,
    float mouth_exhale_y,
    uint32_t now_ms,
    float dt_s
) {
    bool eligible = can_smoke_now(cfg, rt);

    if (st->phase != SMOKE_PHASE_RESTING && !eligible) {
        socio_smoking_interrupt(st);
    } else if (st->phase == SMOKE_PHASE_RESTING) {
        if (now_ms >= st->next_schedule_ms) {
            st->next_schedule_ms = now_ms + pick_next_interval(st, cfg);
            if (eligible) {
                start_sequence(st, cfg);
            }
        }
    }

    if (st->phase != SMOKE_PHASE_RESTING) {
        st->phase_elapsed_ms += (uint32_t)(dt_s * 1000.0f);
        if (st->phase_elapsed_ms >= st->phase_duration_ms) {
            switch (st->phase) {
                case SMOKE_PHASE_APPEARING:
                    st->phase = SMOKE_PHASE_INHALING;
                    st->phase_elapsed_ms = 0;
                    st->phase_duration_ms = (uint32_t)rand_range(&st->rng_state, 1150.0f, 1850.0f);
                    break;
                case SMOKE_PHASE_INHALING:
                    st->phase = SMOKE_PHASE_PAUSING;
                    st->phase_elapsed_ms = 0;
                    st->phase_duration_ms = (uint32_t)rand_range(&st->rng_state, 550.0f, 1050.0f);
                    break;
                case SMOKE_PHASE_PAUSING:
                    st->phase = SMOKE_PHASE_EXHALING;
                    st->phase_elapsed_ms = 0;
                    st->phase_duration_ms = (uint32_t)rand_range(&st->rng_state, 1600.0f, 2350.0f);
                    st->emit_accum = 0.08f;
                    st->puff_drift_bias = (float)st->side * rand_range(&st->rng_state, 0.65f, 1.35f);
                    break;
                case SMOKE_PHASE_EXHALING:
                    if (!st->fast_clear && st->current_puff < st->total_puffs) {
                        st->phase = SMOKE_PHASE_INTER_PUFF;
                        st->phase_elapsed_ms = 0;
                        st->phase_duration_ms = (uint32_t)rand_range(&st->rng_state, 1600.0f, 3400.0f);
                    } else {
                        st->phase = SMOKE_PHASE_DISAPPEARING;
                        st->phase_elapsed_ms = 0;
                        st->phase_duration_ms = st->fast_clear ? 210 : cfg->disappear_ms;
                    }
                    break;
                case SMOKE_PHASE_INTER_PUFF:
                    st->current_puff += 1;
                    st->phase = SMOKE_PHASE_INHALING;
                    st->phase_elapsed_ms = 0;
                    st->phase_duration_ms = (uint32_t)rand_range(&st->rng_state, 1150.0f, 1850.0f);
                    break;
                case SMOKE_PHASE_DISAPPEARING:
                default:
                    st->phase = SMOKE_PHASE_RESTING;
                    st->phase_elapsed_ms = 0;
                    st->phase_duration_ms = 0;
                    st->fast_clear = false;
                    break;
            }
        }
    }

    float prog = st->phase_duration_ms > 0
        ? clampf((float)st->phase_elapsed_ms / (float)st->phase_duration_ms, 0.0f, 1.0f)
        : 0.0f;

    float target_ember = 0.0f;
    st->slide_progress = 0.0f;
    st->inhale_tilt_deg = 0.0f;
    st->eye_relax = 0.0f;
    st->mouth_exhale_open = 0.0f;

    switch (st->phase) {
        case SMOKE_PHASE_APPEARING:
            st->slide_progress = smoothstep01(prog);
            target_ember = 0.24f * st->slide_progress;
            break;
        case SMOKE_PHASE_INHALING:
            st->slide_progress = 1.0f;
            st->inhale_tilt_deg = 4.2f * sinf(prog * 3.14159f);
            st->eye_relax = 0.42f * smoothstep01(clampf(prog * 1.35f, 0.0f, 1.0f));
            target_ember = 0.28f + 0.72f * sinf(prog * 1.57079f);
            break;
        case SMOKE_PHASE_PAUSING:
            st->slide_progress = 1.0f;
            st->eye_relax = 0.3f * (1.0f - prog * 0.4f);
            target_ember = 0.30f;
            break;
        case SMOKE_PHASE_EXHALING:
            st->slide_progress = 1.0f;
            st->mouth_exhale_open = 0.32f * sinf(prog * 3.14159f);
            target_ember = 0.25f;
            break;
        case SMOKE_PHASE_INTER_PUFF:
            st->slide_progress = 1.0f;
            target_ember = 0.25f;
            break;
        case SMOKE_PHASE_DISAPPEARING:
            st->slide_progress = 1.0f - smoothstep01(prog);
            target_ember = 0.0f;
            break;
        case SMOKE_PHASE_RESTING:
        default:
            target_ember = 0.0f;
            break;
    }

    st->ember_thermal += (target_ember - st->ember_thermal) * (1.0f - expf(-4.5f * dt_s));

    if (st->random_pulse_curr < 0.5f) {
        st->random_pulse_curr = 1.0f;
        st->random_pulse_target = 1.0f;
    }
    st->random_sample_timer_s -= dt_s;
    if (st->random_sample_timer_s <= 0.0f) {
        float spread = (st->phase == SMOKE_PHASE_INHALING) ? 0.30f : 0.24f;
        st->random_pulse_target = 1.0f + rand_range(&st->rng_state, -spread, spread);
        st->random_sample_timer_s = rand_range(&st->rng_state, 0.22f, 0.70f);
    }
    st->random_pulse_curr += (st->random_pulse_target - st->random_pulse_curr) * (1.0f - expf(-5.8f * dt_s));

    float breath_wave = sinf((float)now_ms * 0.0018f - 0.35f);
    float breath_amp = (st->phase == SMOKE_PHASE_INHALING) ? 0.08f : 0.22f;
    float pulse_mult = (1.0f + breath_wave * breath_amp) * st->random_pulse_curr;
    st->ember_intensity = clampf(st->ember_thermal * pulse_mult * clampf(cfg->ember_intensity, 0.2f, 1.5f), 0.0f, 1.5f);

    if (st->phase == SMOKE_PHASE_EXHALING && !st->fast_clear) {
        float env = sinf(prog * 3.14159f);
        float rate = (4.0f + 4.4f * env) * clampf(cfg->smoke_density, 0.2f, 1.5f);
        st->emit_accum += dt_s * rate;
        while (st->emit_accum >= 1.0f) {
            st->emit_accum -= 1.0f;
            spawn_smoke_particle(st, cfg, mouth_exhale_x, mouth_exhale_y);
        }
    }

    float age_mult = st->fast_clear ? 3.2f : 1.0f;
    for (int i = 0; i < SOCIO_SMOKE_MAX_PARTICLES; i++) {
        socio_smoke_particle_t *p = &st->particles[i];
        if (!p->active) continue;

        p->age_s += dt_s * age_mult;
        if (p->age_s >= p->max_life_s) {
            p->active = false;
            p->opacity = 0.0f;
            continue;
        }

        float life_t = p->age_s / p->max_life_s;
        float inv_t = 1.0f - life_t;
        float eased_y = 1.0f - (inv_t * inv_t);
        p->y = p->start_y - p->rise_distance * eased_y;
        p->vy = -((2.0f * p->rise_distance) / p->max_life_s) * inv_t;

        float sway_scale = 0.55f + 0.75f * eased_y;
        float sway = (sinf(p->age_s * p->turb_freq + p->turb_phase) +
                      0.42f * sinf(p->age_s * p->turb_freq * 1.73f + p->turb_phase * 1.4f)) *
                     p->turb_amp * sway_scale;
        p->x += (p->vx + sway) * dt_s;
        p->vx *= expf(-0.82f * dt_s);

        p->radius = p->initial_radius + (p->max_radius - p->initial_radius) * eased_y;

        float alpha_curve = (life_t < 0.16f)
            ? (life_t / 0.16f)
            : powf(1.0f - (life_t - 0.16f) / 0.84f, 1.55f);
        p->opacity = p->peak_opacity * alpha_curve;
    }
}
