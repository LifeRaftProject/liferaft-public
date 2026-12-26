idf_component_register(SRCS lr_http.c lr_serve.c
  INCLUDE_DIRS "."
  REQUIRES portal
  PRIV_REQUIRES lwip)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
