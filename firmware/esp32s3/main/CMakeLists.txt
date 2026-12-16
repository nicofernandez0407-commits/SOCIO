idf_component_register(
    SRCS "main.c" "app_state.c"
    INCLUDE_DIRS "."
    REQUIRES face audio network wakeword esp_wifi nvs_flash esp_timer
)
