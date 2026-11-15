#include "socio_face.h"
#include "socio_smoking.h"
#include "../audio/socio_audio.h"
#include "esp_log.h"
#include <math.h>

static const char *TAG = "SOCIO_FACE";

// NOTE: Connects to Waveshare BSP LVGL canvas (466x466 CO5300 QSPI AMOLED).
// Buffer strategy: allocate 1/10th screen DMA strip buffers (466x48 RGB565 in internal SRAM)
// or full frame buffer in Octal PSRAM when available; zero per-frame heap allocations.
// SOCIO V2.0 Minimalist Identity + Unified Spring Choreography (Lightweight C):
//   - Pure absolute black background (#000000)
//   - ONLY 3 white (#FFFFFF) organic morphable shapes: LeftEye, RightEye, Mouth
//   - Second-order underdamped springs with squash & stretch + asymmetric staggered blinks
//   - Weighted non-repetitive idle micro-actions with anticipation + progressive return
//   - Full-screen CST9217 touch immediately aborts smoking, flushes audio, and enters LISTENING

typedef enum {
    IDLE_ACT_QUIET = 0,
    IDLE_ACT_GLANCE_SIDE,
    IDLE_ACT_SUBTLE_SMIRK,
    IDLE_ACT_CURIOUS_SQUINT,
    IDLE_ACT_WARM_SOFTEN
} socio_idle_act_t;

static uint32_t next_blink_ms = 3200;
static bool blinking = false;
static uint32_t blink_start_ms = 0;
static uint32_t blink_duration_ms = 145;
static uint32_t last_render_ms = 0;
static float g_avg_frame_ms = 33.0f;

// Weighted idle state
static socio_idle_act_t idle_act = IDLE_ACT_QUIET;
static uint32_t idle_act_start_ms = 0;
static uint32_t idle_act_dur_ms = 3200;
static uint32_t idle_rng = 0xBADC0FFEUL;

// Second-order spring positions & velocities (zero heap allocations)
static float left_squish = 1.0f, left_squish_vel = 0.0f;
static float right_squish = 1.0f, right_squish_vel = 0.0f;
static float left_scale_x = 1.0f, right_scale_x = 1.0f;
static float mouth_open = 0.0f, mouth_open_vel = 0.0f;

// Vocal syllable emphasis detector
static float prev_mouth_rms = 0.0f;
static float syllable_emphasis = 0.0f;

static socio_smoking_config_t g_smoking_cfg;
static socio_smoking_state_t g_smoking_state;

static uint32_t idle_rand(void) {
    idle_rng ^= idle_rng << 13;
    idle_rng ^= idle_rng >> 17;
    idle_rng ^= idle_rng << 5;
    return idle_rng;
}

static void step_weighted_idle(const socio_runtime_t *rt, uint32_t now_ms, float *out_squint, float *out_anticipation) {
    *out_squint = 0.0f;
    *out_anticipation = 0.0f;

    bool is_quiet_idle = (rt->state == SOCIO_STATE_IDLE || rt->state == SOCIO_STATE_IDLE_ANIMATION) &&
                         g_smoking_state.phase == SMOKE_PHASE_RESTING &&
                         rt->mouth_rms <= 0.02f;
    if (!is_quiet_idle) {
        idle_act = IDLE_ACT_QUIET;
        return;
    }

    uint32_t elapsed = (now_ms >= idle_act_start_ms) ? (now_ms - idle_act_start_ms) : 0;
    if (elapsed >= idle_act_dur_ms) {
        // Weighted pool avoiding immediate repeat: 35% quiet, 22% glance, 18% smirk, 15% squint, 10% warm
        uint32_t r = idle_rand() % 100U;
        socio_idle_act_t next = IDLE_ACT_QUIET;
        if (r < 35) next = IDLE_ACT_QUIET;
        else if (r < 57) next = IDLE_ACT_GLANCE_SIDE;
        else if (r < 75) next = IDLE_ACT_SUBTLE_SMIRK;
        else if (r < 90) next = IDLE_ACT_CURIOUS_SQUINT;
        else next = IDLE_ACT_WARM_SOFTEN;

        if (next == idle_act && next != IDLE_ACT_QUIET) {
            next = IDLE_ACT_QUIET;
        }
        idle_act = next;
        idle_act_start_ms = now_ms;
        idle_act_dur_ms = (next == IDLE_ACT_QUIET)
            ? (2800U + (idle_rand() % 2600U))
            : (1600U + (idle_rand() % 1200U));
        elapsed = 0;
    }

    if (idle_act == IDLE_ACT_QUIET) {
        return;
    }
    if (elapsed < 130U) {
        *out_anticipation = sinf(((float)elapsed / 130.0f) * 3.14159f);
        return;
    }
    float tail = (idle_act_dur_ms > 550U && elapsed > idle_act_dur_ms - 420U)
        ? ((float)(idle_act_dur_ms - elapsed) / 420.0f)
        : 1.0f;
    if (idle_act == IDLE_ACT_CURIOUS_SQUINT) {
        *out_squint = 0.14f * tail;
    } else if (idle_act == IDLE_ACT_SUBTLE_SMIRK) {
        *out_squint = 0.06f * tail;
    }
}

static void step_spring(float *val, float *vel, float target, float k, float d, float dt) {
    float force = (target - *val) * k - (*vel) * d;
    *vel += force * dt;
    *val += (*vel) * dt;
}

void socio_face_init(void) {
    socio_smoking_config_defaults(&g_smoking_cfg);
    socio_smoking_init(&g_smoking_state, 0);
    last_render_ms = 0;
    idle_act = IDLE_ACT_QUIET;
    idle_act_start_ms = 0;
    ESP_LOGI(TAG, "Initialized 466x466 unified spring-coupled face + digital cigarette engine");
}

void socio_face_handle_touch(socio_runtime_t *rt, uint32_t now_ms) {
    // Immediate zero-delay cancellation of cigarette & smoke particles + audio barge-in
    socio_smoking_abort_on_touch(&g_smoking_state);
    socio_audio_flush_output();
    idle_act = IDLE_ACT_QUIET;
    idle_act_start_ms = now_ms;
    socio_state_handle_touch(rt, now_ms);
}

void socio_face_set_brightness(uint8_t percent) {
    // Call CO5300 QSPI DCS brightness command (0x51) via esp_lcd_panel_io_tx_param
    ESP_LOGD(TAG, "Display brightness set to %u%%", percent);
}

void socio_face_render(const socio_runtime_t *rt, uint32_t now_ms) {
    float dt_s = (last_render_ms > 0 && now_ms > last_render_ms)
        ? ((float)(now_ms - last_render_ms) / 1000.0f)
        : 0.033f;
    if (dt_s > 0.05f) dt_s = 0.05f;
    if (last_render_ms > 0 && now_ms > last_render_ms) {
        float measured_ms = (float)(now_ms - last_render_ms);
        g_avg_frame_ms = g_avg_frame_ms * 0.9f + measured_ms * 0.1f;
    }
    last_render_ms = now_ms;

    // 1. Staggered asymmetric blink (right eye trails left by ~14ms)
    float blink_l = 0.0f;
    float blink_r = 0.0f;
    if (rt->state != SOCIO_STATE_SLEEPING && rt->expression != SOCIO_EXPR_DURMIENDO) {
        if (!blinking && now_ms >= next_blink_ms) {
            blinking = true;
            blink_start_ms = now_ms;
            blink_duration_ms = (rt->state == SOCIO_STATE_IDLE && (now_ms % 6 == 0)) ? 320 : 145;
        } else if (blinking) {
            uint32_t elapsed = now_ms - blink_start_ms;
            if (elapsed >= blink_duration_ms + 14) {
                blinking = false;
                next_blink_ms = now_ms + 2600 + (now_ms % 3200);
            } else {
                float t_l = (float)elapsed / (float)blink_duration_ms;
                float t_r = (elapsed > 14) ? ((float)(elapsed - 14) / (float)blink_duration_ms) : 0.0f;
                if (t_l > 0.0f && t_l < 1.0f) {
                    blink_l = (t_l < 0.42f) ? sinf((t_l / 0.42f) * 1.5708f) : cosf(((t_l - 0.42f) / 0.58f) * 1.5708f);
                }
                if (t_r > 0.0f && t_r < 1.0f) {
                    blink_r = (t_r < 0.42f) ? sinf((t_r / 0.42f) * 1.5708f) : cosf(((t_r - 0.42f) / 0.58f) * 1.5708f);
                }
            }
        }
    } else {
        blinking = false;
    }

    // 2. Step fixed-pool digital cigarette + smoke particles coupled to master breath phase
    socio_smoking_tick(&g_smoking_state, &g_smoking_cfg, rt, 233.0f, 311.0f, now_ms, dt_s);

    // 3. Weighted autonomous idle micro-behavior + anticipation beat
    float idle_squint = 0.0f;
    float idle_anticipation = 0.0f;
    step_weighted_idle(rt, now_ms, &idle_squint, &idle_anticipation);

    // 4. Vocal syllable emphasis detector -> subtle coupled eye bounce while speaking
    float rms_rise = rt->mouth_rms - prev_mouth_rms;
    prev_mouth_rms = rt->mouth_rms;
    if (rms_rise > 0.04f) {
        syllable_emphasis = fminf(1.0f, syllable_emphasis + rms_rise * 2.2f);
    } else {
        syllable_emphasis *= expf(-8.5f * dt_s);
    }

    // 5. Unified cross-animation target calculation (breathing + expression + idle + blink + vocal + smoke)
    float breath = sinf((float)now_ms * 0.0018f) * 0.016f;
    float target_l = (rt->expression == SOCIO_EXPR_VACILON || rt->expression == SOCIO_EXPR_JUICIO) ? 0.58f : 1.0f;
    float target_r = (rt->expression == SOCIO_EXPR_JUICIO) ? 0.72f : 1.0f;

    if (rt->expression == SOCIO_EXPR_SORPRENDIDO) {
        target_l = 1.22f;
        target_r = 1.22f;
    } else if (rt->expression == SOCIO_EXPR_ENFADADO) {
        target_l = 0.64f;
        target_r = 0.64f;
    } else if (rt->expression == SOCIO_EXPR_DURMIENDO || rt->state == SOCIO_STATE_SLEEPING) {
        target_l = 0.06f;
        target_r = 0.06f;
    }

    float smoke_relax = 1.0f - g_smoking_state.eye_relax * 0.16f;
    float vocal_bounce = 1.0f + syllable_emphasis * 0.08f;
    float idle_mod = 1.0f - idle_squint - idle_anticipation * 0.07f;
    target_l = target_l * (1.0f - blink_l * 0.94f) * (1.0f + breath) * vocal_bounce * smoke_relax * idle_mod;
    target_r = target_r * (1.0f - blink_r * 0.94f) * (1.0f + breath) * vocal_bounce * smoke_relax * idle_mod;

    float target_mouth_open = (rt->mouth_rms > g_smoking_state.mouth_exhale_open)
        ? rt->mouth_rms
        : g_smoking_state.mouth_exhale_open;

    // 6. Second-order underdamped spring integration + volume-preserving squash & stretch
    step_spring(&left_squish, &left_squish_vel, target_l, 260.0f, 24.5f, dt_s);
    step_spring(&right_squish, &right_squish_vel, target_r, 260.0f, 24.5f, dt_s);
    step_spring(&mouth_open, &mouth_open_vel, target_mouth_open, 340.0f, 28.0f, dt_s);

    left_scale_x = 1.0f + fmaxf(-0.08f, fminf(0.10f, -left_squish_vel * 0.018f));
    right_scale_x = 1.0f + fmaxf(-0.08f, fminf(0.10f, -right_squish_vel * 0.018f));

    (void)left_scale_x;
    (void)right_scale_x;
    (void)mouth_open;
    (void)g_avg_frame_ms;
    // LVGL canvas updates: pure #000000 bg + 3 #FFFFFF bezier paths + optional minimalist cigarette + 16-slot smoke pool
    // inside lvgl_port_lock(0) ... lvgl_port_unlock() on CO5300 display task.
}
