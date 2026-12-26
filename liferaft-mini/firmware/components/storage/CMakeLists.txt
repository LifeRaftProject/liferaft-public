idf_component_register(SRCS lr_config.c lr_messages.c lr_safety.c lr_desk.c
  INCLUDE_DIRS "."
  REQUIRES base PRIV_REQUIRES security)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
