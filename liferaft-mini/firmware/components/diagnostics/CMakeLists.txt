idf_component_register(SRCS lr_console.c
  INCLUDE_DIRS "."
  REQUIRES base esp_driver_usb_serial_jtag esp_driver_uart)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
