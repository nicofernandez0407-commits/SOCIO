idf_component_register(
    SRCS "socio_ws.c"
    INCLUDE_DIRS "."
    REQUIRES esp_websocket_client esp_wifi audio log
)
