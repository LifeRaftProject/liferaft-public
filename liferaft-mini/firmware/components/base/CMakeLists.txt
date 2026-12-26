idf_component_register(SRCS lr_base.c lr_json.c
  INCLUDE_DIRS "."
  REQUIRES heap)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
