import { expect, test } from './fixtures'
import { decodeOnlineQr } from './onlineQr'
import { reviewScreenshot } from './reviewScreenshot'

test.setTimeout(60_000)

for (const role of ['Jack', 'Investigators'] as const) {
  test(`online QR links invite the opponent and resume as ${role}, with independent saved visibility`, async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await page.getByRole('button', { name: 'New game', exact: true }).click()
    await page.getByRole('button', { name: 'Online', exact: true }).click()
    await page.getByRole('button', { name: `Start new game as ${role}`, exact: true }).click()
    const invitation = await page.getByLabel(role === 'Jack' ? 'Online investigator invitation' : 'Online Jack invitation').inputValue()
    const invitationImage = page.getByAltText('Online invitation QR code', { exact: true })
    const resumeImage = page.getByAltText('Online same-side resume QR code', { exact: true })
    const showInvitation = page.getByRole('button', { name: 'Show invitation QR code', exact: true })
    await expect(invitationImage).toHaveCount(0)
    await expect(showInvitation).toHaveAttribute('title', /opponent to open this invitation/)
    await expect(showInvitation).toHaveAttribute('aria-expanded', 'false')
    await showInvitation.click()
    expect(await decodeOnlineQr(page, 'Online invitation QR code')).toBe(invitation)

    await page.getByText(`Resume as ${role} on another device`, { exact: true }).click()
    const resumeLink = await page.getByLabel('Online same-side resume link').inputValue()
    await expect(resumeImage).toHaveCount(0)
    const showResume = page.getByRole('button', { name: 'Show same-side QR code', exact: true })
    await expect(showResume).toHaveAttribute('title', /resume this side on another device/)
    await showResume.click()
    const decodedResume = await decodeOnlineQr(page, 'Online same-side resume QR code')
    expect(decodedResume).toBe(resumeLink)
    expect(decodedResume).not.toBe(invitation)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await reviewScreenshot(page.getByLabel('Online game', { exact: true }), { path: testInfo.outputPath('online-qr-mobile.png') })

    await page.getByRole('button', { name: 'Hide invitation QR code', exact: true }).click()
    await page.reload()
    await expect(showInvitation).toBeVisible()
    await expect(invitationImage).toHaveCount(0)
    expect(await decodeOnlineQr(page, 'Online same-side resume QR code')).toBe(resumeLink)
    await page.getByRole('button', { name: 'Hide same-side QR code', exact: true }).click()
    await page.reload()
    await expect(showResume).toBeVisible()
    await expect(resumeImage).toHaveCount(0)

    await showInvitation.click()
    const decodedInvitation = await decodeOnlineQr(page, 'Online invitation QR code')
    const opponentContext = await browser.newContext()
    const resumedContext = await browser.newContext()
    try {
      const opponent = await opponentContext.newPage()
      await opponent.goto(decodedInvitation)
      await expect(opponent.getByLabel('Online game', { exact: true })).toContainText(`Online · ${role === 'Jack' ? 'Investigators' : 'Jack'}`)
      const resumed = await resumedContext.newPage()
      await resumed.goto(decodedResume)
      await expect(resumed.getByLabel('Online game', { exact: true })).toContainText(`Online · ${role}`)
      await expect(resumed.getByLabel('Online game', { exact: true })).toContainText('Connected')
      await expect(page.getByLabel('Online game', { exact: true })).toContainText('This role connected on another tab or device.')
    } finally {
      await opponentContext.close()
      await resumedContext.close()
    }
  })
}

test('online side-choice invitations have a persistent QR toggle and open the side chooser', async ({ page, browser }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'New game', exact: true }).click()
  await page.getByRole('button', { name: 'Online', exact: true }).click()
  await page.getByRole('button', { name: 'Let opponent choose their side', exact: true }).click()
  const invitation = await page.getByLabel('Online side-choice invitation').inputValue()
  await expect(page.getByAltText('Online invitation QR code', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Show invitation QR code', exact: true }).click()
  expect(await decodeOnlineQr(page, 'Online invitation QR code')).toBe(invitation)
  await page.reload()
  const decoded = await decodeOnlineQr(page, 'Online invitation QR code')
  expect(decoded).toBe(invitation)
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const context = await browser.newContext()
  try {
    const opponent = await context.newPage()
    await opponent.goto(decoded)
    await expect(opponent.getByRole('heading', { name: 'Choose your side', exact: true })).toBeVisible()
  } finally { await context.close() }
  await page.getByRole('button', { name: 'Hide invitation QR code', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Show invitation QR code', exact: true })).toBeVisible()
  await expect(page.getByAltText('Online invitation QR code', { exact: true })).toHaveCount(0)
})
