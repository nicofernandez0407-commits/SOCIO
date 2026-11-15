#pragma once
#include <stdint.h>
#include "../../main/app_state.h"

void socio_face_init(void);
void socio_face_render(const socio_runtime_t *rt, uint32_t now_ms);
void socio_face_handle_touch(socio_runtime_t *rt, uint32_t now_ms);
void socio_face_set_brightness(uint8_t percent);
