import { prepareZXingModule, readBarcodes, writeBarcode } from 'zxing-wasm/full'
import wasmUrl from 'zxing-wasm/full/zxing_full.wasm?url'

prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => path.endsWith('.wasm') ? wasmUrl : prefix + path } })

export { readBarcodes }

export async function createQr(value: string | Uint8Array) {
  const result = await writeBarcode(value, { format: 'QRCode', options: 'ecLevel=L', scale: 6 })
  if (result.error || !result.svg) throw new Error('This link or game is too large for a single QR code. Copy the text or link instead.')
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`
}
