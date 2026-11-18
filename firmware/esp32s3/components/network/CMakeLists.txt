idf_component_register(
    SRCS "socio_ws.c"
    INCLUDE_DIRS "." "../../main"
    REQUIRES esp_websocket_client esp_wifi esp_event esp_netif nvs_flash json mbedtls audio log esp_timer
)
