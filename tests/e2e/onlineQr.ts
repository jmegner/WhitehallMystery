import { readBarcodes } from 'zxing-wasm/full'
import { expect, type Page } from '@playwright/test'

export async function decodeOnlineQr(page: Page, alt: string) {
  const image = page.getByAltText(alt, { exact: true })
  await expect(image).toBeVisible()
  const pixels = await image.evaluate(async element => {
    const image = element as HTMLImageElement
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    return { width: canvas.width, height: canvas.height, data: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data) }
  })
  const results = await readBarcodes({ ...pixels, data: new Uint8ClampedArray(pixels.data) }, { formats: ['QRCode'] })
  expect(results).toHaveLength(1)
  expect(results[0].isValid).toBe(true)
  return results[0].text
}
