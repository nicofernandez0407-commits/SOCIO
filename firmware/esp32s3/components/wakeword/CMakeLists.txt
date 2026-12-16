idf_component_register(
    SRCS "socio_wakeword.c"
    INCLUDE_DIRS "." "../../main"
    REQUIRES audio esp_timer
    PRIV_REQUIRES espressif__esp-sr
)
