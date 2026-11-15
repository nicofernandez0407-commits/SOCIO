#pragma once
#include <stdbool.h>
#include "../../main/app_state.h"

void socio_network_start(socio_runtime_t *rt);
bool socio_ws_send_audio_b64(const char *b64_pcm);
