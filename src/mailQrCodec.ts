import { readBarcodes } from './qrCodec'
import { mailTextFromQr } from './game/byMail'

export async function readMailQr(input: ImageData): Promise<string | null> {
  const results = await readBarcodes(input, { formats: ['QRCode'], tryHarder: true, tryInvert: true })
  const messages = new Set<string>()
  for (const result of results) {
    if (!result.isValid) continue
    try { messages.add(mailTextFromQr(result.bytes)) } catch { /* Other QR codes are not game updates. */ }
  }
  if (messages.size > 1) throw new Error('Multiple game QR codes found. Show only the code you want to load.')
  return messages.values().next().value ?? null
}
