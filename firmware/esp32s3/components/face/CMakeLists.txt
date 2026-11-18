idf_component_register(
    SRCS "socio_face.c" "socio_smoking.c"
    INCLUDE_DIRS "." "../../main"
    REQUIRES driver esp_lcd log esp_timer
)
