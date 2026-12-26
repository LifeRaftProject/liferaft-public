idf_component_register(SRCS lr_update.c
  INCLUDE_DIRS "."
  REQUIRES base)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
