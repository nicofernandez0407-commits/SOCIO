#include "socio_face.h"
#include "socio_smoking.h"
#include "../audio/socio_audio.h"
#include "../../main/socio_config.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "esp_heap_caps.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "esp_log.h"
#include <math.h>
#include <string.h>

static const char *TAG = "SOCIO_FACE";

// Waveshare ESP32-S3-Touch-AMOLED-1.75C (466x466 CO5300 QSPI AMOLED + CST9217 touch)
// Zero per-frame heap allocations: uses a single reusable DMA-capable RGB565 strip buffer (466 x 32).
#define STRIP_ROWS       32
#define RGB565_BLACK     0x0000
#define RGB565_WHITE     0xFFFF
#define RGB565_EMBER     0xFBE0 // #FF7900 in big-endian/little-endian RGB565 approximation
#define RGB565_SMOKE_MID 0x6B4D // subtle neutral grey smoke particle

static esp_lcd_panel_io_handle_t g_lcd_io = NULL;
static esp_lcd_panel_handle_t g_lcd_panel = NULL;
static uint16_t *g_strip_buf = NULL;
static uint8_t g_last_brightness = 100;

static i2c_master_bus_handle_t g_touch_i2c_bus = NULL;
static i2c_master_dev_handle_t g_touch_dev = NULL;
static uint32_t g_last_touch_ms = 0;
static bool g_touch_was_down = false;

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

static void step_weighted_idle(const socio_runtime_t *rt, uint32_t now_ms, float *out_squint, float *out_anticipation, float *out_gaze_x) {
    *out_squint = 0.0f;
    *out_anticipation = 0.0f;
    *out_gaze_x = 0.0f;

    bool is_quiet_idle = (rt->state == SOCIO_STATE_IDLE || rt->state == SOCIO_STATE_IDLE_ANIMATION) &&
                         g_smoking_state.phase == SMOKE_PHASE_RESTING &&
                         rt->mouth_rms <= 0.02f;
    if (!is_quiet_idle) {
        idle_act = IDLE_ACT_QUIET;
        return;
    }

    uint32_t elapsed = (now_ms >= idle_act_start_ms) ? (now_ms - idle_act_start_ms) : 0;
    if (elapsed >= idle_act_dur_ms) {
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

    if (idle_act == IDLE_ACT_QUIET) return;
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
    } else if (idle_act == IDLE_ACT_GLANCE_SIDE) {
        *out_gaze_x = 14.0f * tail * ((idle_act_start_ms & 1U) ? -1.0f : 1.0f);
    }
}

static void step_spring(float *val, float *vel, float target, float k, float d, float dt) {
    float force = (target - *val) * k - (*vel) * d;
    *vel += force * dt;
    *val += (*vel) * dt;
}

static void touch_hw_init(void) {
    gpio_config_t boot_cfg = {
        .pin_bit_mask = (1ULL << PIN_BOOT_BTN) | (1ULL << PIN_TOUCH_INT),
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    gpio_config(&boot_cfg);

    i2c_master_bus_config_t bus_cfg = {
        .i2c_port = I2C_NUM_0,
        .sda_io_num = PIN_I2C_SDA,
        .scl_io_num = PIN_I2C_SCL,
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    if (i2c_new_master_bus(&bus_cfg, &g_touch_i2c_bus) == ESP_OK) {
        i2c_device_config_t dev_cfg = {
            .dev_addr_length = I2C_ADDR_BIT_LEN_7,
            .device_address = CST9217_I2C_ADDR,
            .scl_speed_hz = 400000,
        };
        if (i2c_master_bus_add_device(g_touch_i2c_bus, &dev_cfg, &g_touch_dev) != ESP_OK) {
            g_touch_dev = NULL;
        }
    }
}

void socio_face_attach_lcd(esp_lcd_panel_io_handle_t io_handle, esp_lcd_panel_handle_t panel_handle) {
    g_lcd_io = io_handle;
    g_lcd_panel = panel_handle;
}

void socio_face_init(void) {
    socio_smoking_config_defaults(&g_smoking_cfg);
    socio_smoking_init(&g_smoking_state, 0);
    last_render_ms = 0;
    idle_act = IDLE_ACT_QUIET;
    idle_act_start_ms = 0;

    if (!g_strip_buf) {
        g_strip_buf = (uint16_t *)heap_caps_malloc(
            SOCIO_DISPLAY_WIDTH * STRIP_ROWS * sizeof(uint16_t),
            MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL
        );
        if (!g_strip_buf) {
            g_strip_buf = (uint16_t *)heap_caps_malloc(
                SOCIO_DISPLAY_WIDTH * STRIP_ROWS * sizeof(uint16_t),
                MALLOC_CAP_DEFAULT
            );
        }
    }

    touch_hw_init();
    ESP_LOGI(TAG, "Initialized 466x466 strip-rasterized face + CST9217 touch + digital cigarette");
}

void socio_face_poll_touch(socio_runtime_t *rt, uint32_t now_ms) {
    if (!rt) return;

    bool pressed = (gpio_get_level(PIN_BOOT_BTN) == 0) || (gpio_get_level(PIN_TOUCH_INT) == 0);
    if (!pressed && g_touch_dev) {
        // CST9217 touch register read (finger count byte at reg 0x02 / status packet)
        uint8_t reg = 0x02;
        uint8_t status = 0;
        if (i2c_master_transmit_receive(g_touch_dev, &reg, 1, &status, 1, 5) == ESP_OK) {
            if ((status & 0x0F) > 0 && (status & 0x0F) < 6) {
                pressed = true;
            }
        }
    }

    if (pressed && !g_touch_was_down && (now_ms - g_last_touch_ms) > 220U) {
        g_last_touch_ms = now_ms;
        socio_face_handle_touch(rt, now_ms);
    }
    g_touch_was_down = pressed;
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
    if (percent > 100) percent = 100;
    if (percent == g_last_brightness) return;
    g_last_brightness = percent;

    uint8_t level = (uint8_t)(((uint16_t)percent * 255U) / 100U);
    if (g_lcd_io) {
        // CO5300 QSPI AMOLED MIPI DCS WRDISBV (0x51) brightness control
        esp_lcd_panel_io_tx_param(g_lcd_io, 0x51, &level, 1);
    }
    ESP_LOGD(TAG, "CO5300 brightness set to %u%% (DCS 0x51=%u)", percent, level);
}

static void rasterize_strip_and_flush(
    int y_start,
    int rows,
    float lx, float ly, float lrx, float lry,
    float rx, float ry, float rrx, float rry,
    float mx, float my, float mhalf_w, float m_open, float m_curve
) {
    if (!g_strip_buf) return;
    memset(g_strip_buf, 0, (size_t)SOCIO_DISPLAY_WIDTH * (size_t)rows * sizeof(uint16_t));

    float lrx2 = (lrx > 2.0f) ? (lrx * lrx) : 4.0f;
    float lry2 = (lry > 1.0f) ? (lry * lry) : 1.0f;
    float rrx2 = (rrx > 2.0f) ? (rrx * rrx) : 4.0f;
    float rry2 = (rry > 1.0f) ? (rry * rry) : 1.0f;

    for (int r = 0; r < rows; r++) {
        int y = y_start + r;
        uint16_t *line = &g_strip_buf[r * SOCIO_DISPLAY_WIDTH];

        // Left & right white oval eyes (pure #FFFFFF, no pupils, no eyebrows)
        float dy_l = (float)y - ly;
        float dy_l_n = (dy_l * dy_l) / lry2;
        if (dy_l_n <= 1.0f) {
            float span = sqrtf((1.0f - dy_l_n) * lrx2);
            int x0 = (int)(lx - span);
            int x1 = (int)(lx + span);
            if (x0 < 0) x0 = 0;
            if (x1 >= SOCIO_DISPLAY_WIDTH) x1 = SOCIO_DISPLAY_WIDTH - 1;
            for (int x = x0; x <= x1; x++) line[x] = RGB565_WHITE;
        }

        float dy_r = (float)y - ry;
        float dy_r_n = (dy_r * dy_r) / rry2;
        if (dy_r_n <= 1.0f) {
            float span = sqrtf((1.0f - dy_r_n) * rrx2);
            int x0 = (int)(rx - span);
            int x1 = (int)(rx + span);
            if (x0 < 0) x0 = 0;
            if (x1 >= SOCIO_DISPLAY_WIDTH) x1 = SOCIO_DISPLAY_WIDTH - 1;
            for (int x = x0; x <= x1; x++) line[x] = RGB565_WHITE;
        }

        // Minimalist white curved Bezier mouth stroke / open capsule
        if (fabsf((float)y - my) < (24.0f + m_open * 34.0f)) {
            int mx0 = (int)(mx - mhalf_w);
            int mx1 = (int)(mx + mhalf_w);
            if (mx0 < 0) mx0 = 0;
            if (mx1 >= SOCIO_DISPLAY_WIDTH) mx1 = SOCIO_DISPLAY_WIDTH - 1;
            float stroke_r = 6.5f + m_open * 16.0f;
            for (int x = mx0; x <= mx1; x++) {
                float u = ((float)x - mx) / mhalf_w; // -1..1
                float arch_y = my + m_curve * (1.0f - u * u);
                float env = sqrtf(fmaxf(0.0f, 1.0f - u * u));
                float thick = 5.5f + m_open * 18.0f * env;
                if (fabsf((float)y - arch_y) <= thick && thick <= stroke_r + 8.0f) {
                    line[x] = RGB565_WHITE;
                }
            }
        }
    }

    // Cigarette + smoke particles drawn in minimal monochrome/ember palette when active
    if (g_smoking_state.slide_progress > 0.05f) {
        int cig_y = (int)my + 8;
        int cig_x0 = (int)mx + (int)(g_smoking_state.side * 12);
        int cig_x1 = cig_x0 + (int)(g_smoking_state.side * 48.0f * g_smoking_state.slide_progress);
        int lo_x = cig_x0 < cig_x1 ? cig_x0 : cig_x1;
        int hi_x = cig_x0 > cig_x1 ? cig_x0 : cig_x1;
        for (int r = 0; r < rows; r++) {
            int y = y_start + r;
            if (abs(y - cig_y) <= 3) {
                for (int x = lo_x; x <= hi_x; x++) {
                    if (x >= 0 && x < SOCIO_DISPLAY_WIDTH) {
                        g_strip_buf[r * SOCIO_DISPLAY_WIDTH + x] =
                            (abs(x - cig_x1) <= 4 && g_smoking_state.ember_intensity > 0.1f)
                            ? RGB565_EMBER
                            : RGB565_WHITE;
                    }
                }
            }
        }
    }

    for (int i = 0; i < SOCIO_SMOKE_MAX_PARTICLES; i++) {
        const socio_smoke_particle_t *p = &g_smoking_state.particles[i];
        if (!p->active || p->opacity < 0.05f) continue;
        int py0 = (int)(p->y - p->radius);
        int py1 = (int)(p->y + p->radius);
        if (py1 < y_start || py0 >= y_start + rows) continue;
        float pr2 = p->radius * p->radius;
        for (int r = 0; r < rows; r++) {
            int y = y_start + r;
            float dy = (float)y - p->y;
            if (dy * dy > pr2) continue;
            float span = sqrtf(pr2 - dy * dy);
            int x0 = (int)(p->x - span);
            int x1 = (int)(p->x + span);
            for (int x = x0; x <= x1; x++) {
                if (x >= 0 && x < SOCIO_DISPLAY_WIDTH) {
                    if (g_strip_buf[r * SOCIO_DISPLAY_WIDTH + x] == RGB565_BLACK) {
                        g_strip_buf[r * SOCIO_DISPLAY_WIDTH + x] = RGB565_SMOKE_MID;
                    }
                }
            }
        }
    }

    if (g_lcd_panel) {
        esp_lcd_panel_draw_bitmap(g_lcd_panel, 0, y_start, SOCIO_DISPLAY_WIDTH, y_start + rows, g_strip_buf);
    }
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
    if (rt->state != SOCIO_STATE_SLEEPING && rt->state != SOCIO_STATE_REST_MODE && rt->expression != SOCIO_EXPR_DURMIENDO) {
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

    // 2. Step fixed-pool digital cigarette + smoke particles
    socio_smoking_tick(&g_smoking_state, &g_smoking_cfg, rt, 233.0f, 311.0f, now_ms, dt_s);

    // 3. Weighted autonomous idle micro-behavior + anticipation beat
    float idle_squint = 0.0f;
    float idle_anticipation = 0.0f;
    float idle_gaze_x = 0.0f;
    step_weighted_idle(rt, now_ms, &idle_squint, &idle_anticipation, &idle_gaze_x);

    // 4. Vocal syllable emphasis detector -> subtle coupled eye bounce while speaking
    float rms_rise = rt->mouth_rms - prev_mouth_rms;
    prev_mouth_rms = rt->mouth_rms;
    if (rms_rise > 0.04f) {
        syllable_emphasis = fminf(1.0f, syllable_emphasis + rms_rise * 2.2f);
    } else {
        syllable_emphasis *= expf(-8.5f * dt_s);
    }

    // 5. Unified cross-animation target calculation
    float breath = sinf((float)now_ms * 0.0018f) * 0.016f;
    float target_l = (rt->expression == SOCIO_EXPR_VACILON || rt->expression == SOCIO_EXPR_JUICIO) ? 0.58f : 1.0f;
    float target_r = (rt->expression == SOCIO_EXPR_JUICIO || rt->expression == SOCIO_EXPR_GUINANDO) ? 0.12f : 1.0f;

    if (rt->expression == SOCIO_EXPR_SORPRENDIDO) {
        target_l = 1.22f;
        target_r = 1.22f;
    } else if (rt->expression == SOCIO_EXPR_ENFADADO || rt->expression == SOCIO_EXPR_DESCONFIADO) {
        target_l = 0.64f;
        target_r = 0.72f;
    } else if (rt->expression == SOCIO_EXPR_DURMIENDO || rt->state == SOCIO_STATE_SLEEPING || rt->state == SOCIO_STATE_REST_MODE) {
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

    // 7. Strip rasterization to CO5300 QSPI AMOLED (when panel attached; 100% safe no-op otherwise)
    if (g_strip_buf && g_lcd_panel) {
        float eye_y = 184.0f + sinf((float)now_ms * 0.0018f) * 2.5f;
        float lx = 152.0f + idle_gaze_x;
        float rx = 314.0f + idle_gaze_x;
        float lrx = 46.0f * left_scale_x;
        float lry = 62.0f * fmaxf(0.05f, left_squish);
        float rrx = 46.0f * right_scale_x;
        float rry = 62.0f * fmaxf(0.05f, right_squish);
        float smile_curve = (rt->expression == SOCIO_EXPR_RIENDO || rt->expression == SOCIO_EXPR_CELEBRANDO) ? 28.0f :
                            (rt->expression == SOCIO_EXPR_ENFADADO) ? -14.0f : 18.0f;

        for (int y = 0; y < SOCIO_DISPLAY_HEIGHT; y += STRIP_ROWS) {
            int rows = (y + STRIP_ROWS <= SOCIO_DISPLAY_HEIGHT) ? STRIP_ROWS : (SOCIO_DISPLAY_HEIGHT - y);
            rasterize_strip_and_flush(
                y, rows,
                lx, eye_y, lrx, lry,
                rx, eye_y, rrx, rry,
                233.0f, 326.0f, 92.0f, fmaxf(0.0f, mouth_open), smile_curve
            );
        }
    }
    (void)g_avg_frame_ms;
}
