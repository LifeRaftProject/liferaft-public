idf_component_register(SRCS lr_packages.c lr_incoming.c "${LR_GENERATED}/lr_assets_table.c"
  INCLUDE_DIRS "."
  REQUIRES base security storage)
target_compile_options(${COMPONENT_LIB} PRIVATE -Wall -Wextra -Wno-missing-field-initializers)
set_source_files_properties("${LR_GENERATED}/lr_assets_table.c" PROPERTIES COMPILE_DEFINITIONS "LR_ASSET_FILE=\"${LR_GENERATED}/lr_assets.bin\"" OBJECT_DEPENDS "${LR_GENERATED}/lr_assets.bin")
