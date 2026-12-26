idf_component_register(SRCS lr_app.c
  INCLUDE_DIRS "."
  REQUIRES base security storage content updates power)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
