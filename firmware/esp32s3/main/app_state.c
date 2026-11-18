#include "app_state.h"
#include "socio_config.h"

void socio_state_init(socio_runtime_t *rt) {
    rt->state = SOCIO_STATE_OFFLINE;
    rt->expression = SOCIO_EXPR_NORMAL;
    rt->prop = SOCIO_PROP_NONE;
    rt->mouth_rms = 0.0f;
    rt->serious_mode = false;
    rt->wifi_connected = false;
    rt->ws_connected = false;
    rt->low_power_mode = false;
    rt->last_activity_ms = 0;
}

uint8_t socio_state_get_priority(socio_state_t s) {
    switch (s) {
        case SOCIO_STATE_OFFLINE:         return 100;
        case SOCIO_STATE_ERROR:           return 95;
        case SOCIO_STATE_EVENT_INTERRUPT: return 92;
        case SOCIO_STATE_RECONNECTING:    return 90;
        case SOCIO_STATE_LISTENING:       return 85;
        case SOCIO_STATE_SPEAKING:        return 80;
        case SOCIO_STATE_LAUGHING:        return 78;
        case SOCIO_STATE_CELEBRATING:     return 77;
        case SOCIO_STATE_SURPRISED:       return 76;
        case SOCIO_STATE_THINKING:        return 75;
        case SOCIO_STATE_TEASING:         return 70;
        case SOCIO_STATE_DRINKING:        return 62;
        case SOCIO_STATE_COFFEE:          return 60;
        case SOCIO_STATE_SLEEPING:        return 40;
        case SOCIO_STATE_REST_MODE:       return 38;
        case SOCIO_STATE_SMOKING:         return 30;
        case SOCIO_STATE_IDLE_ANIMATION:  return 20;
        case SOCIO_STATE_IDLE:
        default:                          return 10;
    }
}

void socio_state_transition(socio_runtime_t *rt, socio_state_t next, uint32_t now_ms) {
    if (!rt->wifi_connected && next != SOCIO_STATE_OFFLINE &&
        next != SOCIO_STATE_SLEEPING && next != SOCIO_STATE_REST_MODE) {
        rt->state = SOCIO_STATE_OFFLINE;
        return;
    }
    if (rt->wifi_connected && !rt->ws_connected && next != SOCIO_STATE_RECONNECTING &&
        next != SOCIO_STATE_OFFLINE && next != SOCIO_STATE_SLEEPING &&
        next != SOCIO_STATE_REST_MODE && next != SOCIO_STATE_ERROR) {
        rt->state = SOCIO_STATE_RECONNECTING;
        return;
    }
    rt->state = next;
    if (next == SOCIO_STATE_LISTENING || next == SOCIO_STATE_SPEAKING || next == SOCIO_STATE_EVENT_INTERRUPT) {
        rt->last_activity_ms = now_ms;
        rt->low_power_mode = false;
        // Interrupt oral props that interfere with speech mouth movement
        if (rt->prop == SOCIO_PROP_CIGAR || rt->prop == SOCIO_PROP_BEER_BOTTLE || rt->prop == SOCIO_PROP_COFFEE_CUP) {
            rt->prop = SOCIO_PROP_NONE;
        }
    }
    if (next == SOCIO_STATE_REST_MODE || next == SOCIO_STATE_SLEEPING) {
        rt->low_power_mode = true;
    }
}

void socio_state_handle_barge_in(socio_runtime_t *rt, uint32_t now_ms) {
    rt->mouth_rms = 0.0f;
    rt->prop = SOCIO_PROP_NONE;
    socio_state_transition(rt, SOCIO_STATE_LISTENING, now_ms);
}

void socio_state_handle_touch(socio_runtime_t *rt, uint32_t now_ms) {
    // Immediate priority preemption from SMOKING, SPEAKING, THINKING, SLEEPING, REST_MODE, IDLE -> LISTENING
    rt->mouth_rms = 0.0f;
    rt->prop = SOCIO_PROP_NONE;
    rt->low_power_mode = false;
    rt->last_activity_ms = now_ms;
    rt->expression = SOCIO_EXPR_ESCUCHANDO;
    socio_state_transition(rt, SOCIO_STATE_LISTENING, now_ms);
}

void socio_state_tick(socio_runtime_t *rt, uint32_t now_ms) {
    if (!rt->wifi_connected) {
        if (rt->state != SOCIO_STATE_OFFLINE) {
            rt->state = SOCIO_STATE_OFFLINE;
            rt->mouth_rms = 0.0f;
        }
        return;
    }
    if (!rt->ws_connected) {
        if (rt->state != SOCIO_STATE_RECONNECTING) {
            rt->state = SOCIO_STATE_RECONNECTING;
            rt->mouth_rms = 0.0f;
        }
        return;
    }

    uint32_t idle_elapsed = (now_ms >= rt->last_activity_ms) ? (now_ms - rt->last_activity_ms) : 0;

    if ((rt->state == SOCIO_STATE_IDLE || rt->state == SOCIO_STATE_IDLE_ANIMATION) &&
        idle_elapsed > SOCIO_SLEEP_TIMEOUT_MS) {
        rt->state = SOCIO_STATE_SLEEPING;
        rt->expression = SOCIO_EXPR_DURMIENDO;
        rt->low_power_mode = true;
        return;
    }

    if (rt->state == SOCIO_STATE_SLEEPING && idle_elapsed > SOCIO_REST_TIMEOUT_MS) {
        rt->state = SOCIO_STATE_REST_MODE;
        rt->low_power_mode = true;
    }
}
