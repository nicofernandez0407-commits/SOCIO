#pragma once
#include "esp_err.h"
#include "app_state.h"

/**
 * Palabra de activación sin internet (ESP-SR WakeNet de Espressif), idea sacada de
 * xiaozhi-esp32. Mientras SOCIO no escucha ni habla, analiza el micro y, al oír la
 * palabra, pasa a LISTENING igual que si le tocaras la pantalla.
 *
 * El modelo se elige en menuconfig (ESP Speech Recognition → Load Multiple Wake Words).
 * Espressif no tiene modelo de «Oye Socio» en español: hasta entrenar uno a medida
 * (servicio de Espressif) se usa uno de los de serie, por defecto «Hi ESP».
 */
esp_err_t socio_wakeword_start(socio_runtime_t *rt);
