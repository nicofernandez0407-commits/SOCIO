#pragma once
#include <stdint.h>
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "../../main/app_state.h"

void socio_face_init(void);
void socio_face_attach_lcd(esp_lcd_panel_io_handle_t io_handle, esp_lcd_panel_handle_t panel_handle);
void socio_face_render(const socio_runtime_t *rt, uint32_t now_ms);
void socio_face_poll_touch(socio_runtime_t *rt, uint32_t now_ms);
void socio_face_handle_touch(socio_runtime_t *rt, uint32_t now_ms);
void socio_face_set_brightness(uint8_t percent);
