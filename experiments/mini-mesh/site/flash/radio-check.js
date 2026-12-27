// Inspection only. A USB identity is insufficient to authorize radio firmware.
export async function inspectRadio(loader) {
  await loader.detectChip('default_reset', 3)
  if (loader.chip?.CHIP_NAME !== 'ESP32-S3' || loader.secureDownloadMode !== false || loader.IS_STUB || loader.syncStubDetected)
    throw Error('Unrecognized chip or boot mode')
  const sec = await loader.getSecurityInfo()
  if (sec?.chipId !== 9 || sec.flashCryptCnt !== 0 ||
      !Number.isInteger(sec.flags) || sec.flags !== 0 ||
      sec.parsedFlags?.SECURE_BOOT_EN !== false || sec.parsedFlags?.SECURE_DOWNLOAD_ENABLE !== false)
    throw Error('Protected or unknown settings')
  // ROM SPI_ATTACH takes an extra four reserved bytes compared to the RAM stub.
  await loader.checkCommand('attach SPI flash', loader.ESP_SPI_ATTACH, new Uint8Array(8))
  const capacity = await loader.detectFlashSize()
  if (capacity !== '8MB') throw Error('Unexpected capacity')
  return 'ESP32-S3 · 8 MB detected. This matches the lab capacity. Check the V3 marking and antenna separately. No installer is available for this board yet.'
}
