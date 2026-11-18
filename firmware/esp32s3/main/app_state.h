#pragma once
#include <stdbool.h>
#include <stdint.h>

typedef enum {
    SOCIO_STATE_IDLE = 0,
    SOCIO_STATE_IDLE_ANIMATION,
    SOCIO_STATE_LISTENING,
    SOCIO_STATE_THINKING,
    SOCIO_STATE_SPEAKING,
    SOCIO_STATE_LAUGHING,
    SOCIO_STATE_SMOKING,
    SOCIO_STATE_DRINKING,
    SOCIO_STATE_COFFEE,
    SOCIO_STATE_CELEBRATING,
    SOCIO_STATE_SLEEPING,
    SOCIO_STATE_SURPRISED,
    SOCIO_STATE_TEASING,
    SOCIO_STATE_OFFLINE,
    SOCIO_STATE_RECONNECTING,
    SOCIO_STATE_REST_MODE,
    SOCIO_STATE_EVENT_INTERRUPT,
    SOCIO_STATE_ERROR
} socio_state_t;

typedef enum {
    SOCIO_EXPR_NORMAL = 0,
    SOCIO_EXPR_VACILON,
    SOCIO_EXPR_JUICIO,
    SOCIO_EXPR_RIENDO,
    SOCIO_EXPR_SORPRENDIDO,
    SOCIO_EXPR_DURMIENDO,
    SOCIO_EXPR_PENSANDO,
    SOCIO_EXPR_ENFADADO,
    SOCIO_EXPR_EMPATICO,
    SOCIO_EXPR_ESCUCHANDO,
    SOCIO_EXPR_GUINANDO,
    SOCIO_EXPR_CELEBRANDO,
    SOCIO_EXPR_DESCONFIADO
} socio_expression_t;

typedef enum {
    SOCIO_PROP_NONE = 0,
    SOCIO_PROP_CIGAR,
    SOCIO_PROP_SUNGLASSES,
    SOCIO_PROP_BEER_BOTTLE,
    SOCIO_PROP_COFFEE_CUP,
    SOCIO_PROP_CONFETTI,
    SOCIO_PROP_CROWN
} socio_prop_t;

typedef struct {
    socio_state_t state;
    socio_expression_t expression;
    socio_prop_t prop;
    float mouth_rms;        // 0.0f .. 1.0f
    bool serious_mode;
    bool wifi_connected;
    bool ws_connected;
    bool low_power_mode;
    uint32_t last_activity_ms;
} socio_runtime_t;

void socio_state_init(socio_runtime_t *rt);
uint8_t socio_state_get_priority(socio_state_t s);
void socio_state_transition(socio_runtime_t *rt, socio_state_t next, uint32_t now_ms);
void socio_state_handle_barge_in(socio_runtime_t *rt, uint32_t now_ms);
void socio_state_handle_touch(socio_runtime_t *rt, uint32_t now_ms);
void socio_state_tick(socio_runtime_t *rt, uint32_t now_ms);
