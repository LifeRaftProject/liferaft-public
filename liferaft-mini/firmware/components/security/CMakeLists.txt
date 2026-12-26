idf_component_register(SRCS lr_crypto.c lr_auth.c
  INCLUDE_DIRS "."
  REQUIRES base mbedtls storage)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
