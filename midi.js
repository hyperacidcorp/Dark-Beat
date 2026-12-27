/* MIDI: Web MIDI (USB y equipos ya conectados por el sistema) y BLE-MIDI directo */
const BLE_SERVICE = '03b80e5a-ede8-4b0d-9ea0-cef3efb4c9f9';
const BLE_CHAR = '7772e5db-3868-4112-a1a9-f2669d106bf3';

/* Un paquete BLE-MIDI: cabecera, y mensajes precedidos por marca de tiempo; admite running status y SysEx */
function makeBleParser(emit) {
  let sysex = false;
  return bytes => {
    let status = 0, i = 1, data = [];
    while (i < bytes.length) {
      let b = bytes[i];
      if (b & 0x80) {                       // marca de tiempo
        const nx = bytes[i + 1];
        if (nx === undefined) break;
        if (nx & 0x80) {                    // marca seguida de status
          i += 2; data = [];
          if (nx === 0xf0) { sysex = true; status = 0; }
          else if (nx === 0xf7) sysex = false;
          else if (nx < 0xf0) { status = nx; sysex = false; }
          else if (nx < 0xf8) status = 0;
          continue;
        }
        i++; data = []; continue;           // marca seguida de datos (running status)
      }
      i++;
      if (sysex || !status) continue;
      data.push(b);
      const need = (status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0 ? 1 : 2;
      if (data.length === need) { emit([status, data[0], data[1] || 0]); data = []; }
    }
  };
}
async function connectBle(emit, onState) {
  if (!navigator.bluetooth) throw new Error('Este navegador no tiene Web Bluetooth. Usa Chrome en Android.');
  const dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [BLE_SERVICE] }] });
  const open = async () => {
    const gatt = await dev.gatt.connect();
    const c = await (await gatt.getPrimaryService(BLE_SERVICE)).getCharacteristic(BLE_CHAR);
    const parse = makeBleParser(emit);
    c.addEventListener('characteristicvaluechanged', e => parse(new Uint8Array(e.target.value.buffer)));
    await c.startNotifications();
    onState('Bluetooth: ' + (dev.name || 'dispositivo MIDI'));
  };
  dev.addEventListener('gattserverdisconnected', () => { onState('Bluetooth desconectado'); emit(null); });
  await open();
}
async function connectWebMidi(emit, onState) {
  if (!navigator.requestMIDIAccess) throw new Error('Este navegador no tiene Web MIDI.');
  const access = await navigator.requestMIDIAccess();
  const bind = () => {
    const names = [];
    for (const i of access.inputs.values()) { i.onmidimessage = e => emit(Array.from(e.data)); names.push(i.name); }
    onState(names.length ? 'MIDI: ' + names.join(', ') : 'No hay entradas MIDI');
  };
  access.onstatechange = bind; bind();
}
