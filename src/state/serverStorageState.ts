/**
 * Bendera sederhana: apakah penyimpanan server siap dipakai di sesi ini
 * (hidrasi awal sukses). Aset media hanya dicerminkan ke server bila true,
 * agar server yang sedang mati tidak membuat unggahan menumpuk.
 */
let ready = false;

export function isServerStorageReady(): boolean {
  return ready;
}

export function setServerStorageReady(value: boolean): void {
  ready = value;
}
