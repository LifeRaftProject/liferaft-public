idf_component_register(SRCS lr_dns.c lr_guests.c
  INCLUDE_DIRS "."
  REQUIRES base)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
