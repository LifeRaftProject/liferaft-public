idf_component_register(SRCS lr_power.c
  INCLUDE_DIRS "."
  REQUIRES storage)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
