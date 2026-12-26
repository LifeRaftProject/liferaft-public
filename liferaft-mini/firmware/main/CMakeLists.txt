idf_component_register(SRCS main.c lr_device.c lr_server.c lr_network.c
  INCLUDE_DIRS "." "${LR_GENERATED}"
  PRIV_REQUIRES base security storage content updates power buttons wifi portal http diagnostics
    app_update bootloader_support efuse esp_app_format esp_driver_gpio esp_driver_sdspi esp_driver_spi esp_driver_usb_serial_jtag
    esp_eth esp_event esp_netif esp_partition esp_psram esp_timer esp_wifi fatfs lwip nvs_flash sdmmc spi_flash)
# Nothing refers to the board mark, so the linker has to be told to keep it.
target_link_libraries(${COMPONENT_LIB} INTERFACE "-u lr_mark")
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
