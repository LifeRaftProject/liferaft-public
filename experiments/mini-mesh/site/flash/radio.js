import {ESPLoader,Transport} from './loader.js'
import {inspectRadio} from './radio-check.js'
const button = document.querySelector('#identify')
const state = document.querySelector('#result')
if (navigator.serial) {
  button.disabled = false
  state.textContent = 'Ready to check a spare board.'
}
button.onclick = async () => {
  button.disabled = true
  let transport, loader
  try {
    const port = await navigator.serial.requestPort({filters:[{usbVendorId:0x10c4,usbProductId:0xea60}]})
    state.textContent = 'Checking the chip, protection settings and flash size…'
    transport = new Transport(port,false)
    loader = new ESPLoader({transport,baudrate:115200,romBaudrate:115200,terminal:{clean(){},write(){},writeLine(){}},debugLogging:false})
    state.textContent = await inspectRadio(loader)
  } catch (err) {
    state.textContent = err.name === 'NotFoundError' ? 'Cancelled.' : 'Could not confirm an unprotected 8 MB ESP32-S3. Check the cable, model and port. Do not use the classic installer.'
  } finally {
    if (loader?.chip) {
      try { await loader.after('hard_reset',false) }
      catch { state.textContent += ' Restart the board manually.' }
    }
    if (transport) await transport.disconnect().catch(()=>{})
    button.disabled = false
  }
}
