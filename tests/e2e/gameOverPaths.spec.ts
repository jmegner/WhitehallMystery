import { expect, test, type Page } from '@playwright/test'
import { reviewScreenshot } from './reviewScreenshot'
import { createInitialGame, legalInspectorActionCircles } from '../../src/game/gameEngine'
import { gameHistoryReducer, type GameHistory } from '../../src/game/history'
import type { GameState } from '../../src/game/types'

const id = 'game-over-paths'
const key = `whitehall-mystery.saved-game.v1.${id}`
function finishedHistory(): GameHistory {
  const base: GameState = { ...createInitialGame(), stage: 'investigatorAction', inspectorActionMode: 'arrest',
    discoveryLocations: [33, 46, 147, 159], reachedDiscoveries: [33, 46, 147],
    investigatorPositions: { yellow: 'CF', blue: 'DC', red: 'HZ' } }
  const target = legalInspectorActionCircles(base)[0]!
  const paths = [[33, 44, 55, 44, 46], [46, 60, 147], [147, 86, target]]
  const history: GameHistory = { cursor: 2, pendingReveal: null, entries: paths.map((roundTrail, index) => ({
    state: { ...base, round: index + 1, roundTrail, moveSlot: roundTrail.length - 1, currentJack: roundTrail.at(-1)!,
      publicRound: { start: roundTrail[0]!, observations: [], moves: (index === 0 ? [
        { type: 'coach' as const, startSlot: 1, endSlot: 2 }, { type: 'alley' as const, startSlot: 3, endSlot: 3 },
        { type: 'normal' as const, startSlot: 4, endSlot: 4 },
      ] : [
        { type: index === 1 ? 'boat' as const : 'normal' as const, startSlot: 1, endSlot: 1 },
        { type: 'normal' as const, startSlot: 2, endSlot: 2 },
      ]).map(move => ({ ...move, investigatorPositions: { yellow: 'CF', blue: 'DC', red: 'HZ' } })) } },
    action: index === 0 ? null : { type: 'continueHandoff' }, counted: index !== 0,
  })) }
  return gameHistoryReducer(history, { type: 'apply', action: { type: 'arrestCircle', circleId: target } })
}

async function restore(page: Page, history: GameHistory) {
  await page.addInitScript(({ history, id, key }) => {
    if (localStorage.getItem(key)) return
    localStorage.setItem('whitehall-mystery.saved-games-migrated.v1', 'true')
    localStorage.setItem('whitehall-mystery.active-game.v1', id)
    localStorage.setItem(key, JSON.stringify({ id, mode: 'same-device', role: 'jack', history,
      startedAt: Date.now(), savedAt: Date.now() }))
  }, { history, id, key })
}

test('game-over past displays selected rounds and all rounds, preserving preferences and undo privacy', async ({ page }) => {
  const history = finishedHistory()
  await restore(page, history)
  await page.goto('/')
  await expect(page.locator('[data-active-playing-piece]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Focus [JYBR]$/, exact: true })).toHaveCount(0)
  const past = page.getByRole('checkbox', { name: 'past', exact: true })
  const round = page.getByRole('combobox', { name: 'round', exact: true })
  await expect(past).not.toBeChecked()
  await expect(round.locator('option')).toHaveText(['1', '2', '3', 'all'])
  await expect(round).toHaveValue('all')
  await expect(page.locator('.past-path-line')).toHaveCount(0)
  await past.check()
  await expect(page.locator('.past-path-line')).toHaveCount(8)
  await expect(page.locator('.past-path-step text')).toHaveText(['1.1C,1.3A', '1.2C', '1.4', '2.1B', '2.2', '3.1', '3.2'])
  for (const index of [1, 2, 3]) {
    await round.selectOption(String(index))
    const moves = index === 1 ? 4 : 2
    await expect(page.locator('.past-path-line')).toHaveCount(moves)
    await expect(page.locator(`.past-path-line[data-round="${index}"]`)).toHaveCount(moves)
    await expect(page.locator('.past-path-step')).toHaveCount(index === 1 ? 3 : moves)
  }
  await round.selectOption('2')
  await page.reload()
  await expect(past).toBeChecked()
  await expect(round).toHaveValue('2')
  await expect(page.locator('.past-path-line[data-round="2"]')).toHaveCount(2)
  await reviewScreenshot(page, { path: test.info().outputPath('game-over-round-2.png') })
  await round.selectOption('all')
  await reviewScreenshot(page, { path: test.info().outputPath('game-over-all-rounds.png') })
  await past.uncheck()
  await page.reload()
  await expect(past).not.toBeChecked()
  await expect(round).toHaveValue('all')
  await expect(page.locator('.past-path-line')).toHaveCount(0)
  await past.check()
  const dialogs: string[] = []
  page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss() })
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(past).toHaveCount(0)
  await expect(round).toHaveCount(0)
  await expect(page.locator('.past-path-line')).toHaveCount(0)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect(past).toBeChecked()
  await expect(page.locator('.past-path-line')).toHaveCount(8)
  expect(dialogs).toEqual([])
  expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).history, key)).toEqual(history)
})

test('the floating round dropdown mirrors the toolbar while the finished board fills the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 320 })
  await restore(page, finishedHistory())
  await page.goto('/')
  const toolbarRound = page.locator('.board-toolbar').getByRole('combobox', { name: 'round', exact: true })
  const topbar = page.locator('.floating-map-topbar')
  const floatingRound = topbar.getByRole('combobox', { name: 'round', exact: true })
  const winner = topbar.getByRole('status', { name: 'Game winner', exact: true })
  const centerBoard = () => page.locator('.board-frame').evaluate(board =>
    board.scrollIntoView({ block: 'center', behavior: 'instant' }))

  await expect(floatingRound).toHaveCount(0)
  await page.getByRole('checkbox', { name: 'past', exact: true }).check()
  await toolbarRound.selectOption('2')
  await centerBoard()
  await expect(topbar).toHaveCSS('position', 'fixed')
  await expect(floatingRound).toBeInViewport()
  await expect(floatingRound).toHaveValue('2')
  await expect(winner).toHaveText('Investigators win')
  const winnerBox = (await winner.boundingBox())!
  const roundBox = (await topbar.locator('.past-round-select').boundingBox())!
  expect(winnerBox.x + winnerBox.width).toBeLessThanOrEqual(roundBox.x)
  expect(Math.abs(winnerBox.height - roundBox.height)).toBeLessThan(1)
  await expect(winner).toHaveCSS('font-size', await floatingRound.evaluate(element => getComputedStyle(element).fontSize))
  await floatingRound.selectOption('1')
  await expect(toolbarRound).toHaveValue('1')
  await expect(page.locator('.past-path-line')).toHaveCount(4)
  await expect(page.locator('.past-path-line[data-round="1"]')).toHaveCount(4)

  await page.reload()
  await centerBoard()
  await expect(floatingRound).toHaveValue('1')
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(floatingRound).toHaveCount(0)
  await expect(winner).toHaveCount(0)
  await expect(toolbarRound).toHaveValue('1')
})

test.describe('finished game on touch devices', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test.beforeEach(async ({ page, browserName }) => {
    if (browserName === 'firefox') await page.addInitScript(() => {
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 })
    })
  })

  test('floats the round selector in the unzoomed overview', async ({ page }) => {
    await restore(page, finishedHistory())
    await page.goto('/')
    const floatingRound = page.locator('.floating-map-topbar').getByRole('combobox', { name: 'round', exact: true })
    const toolbarRound = page.locator('.board-toolbar').getByRole('combobox', { name: 'round', exact: true })
    await expect(floatingRound).toBeInViewport()
    await expect(page.getByRole('group', { name: 'Floating map controls' })).toHaveCount(0)
    await expect(page.getByRole('status', { name: 'Floating turn summary' })).toHaveCount(0)
    expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1)
    await floatingRound.selectOption('2')
    await expect(toolbarRound).toHaveValue('2')
    await page.getByRole('checkbox', { name: 'past', exact: true }).check()
    await expect(page.locator('.past-path-line')).toHaveCount(2)
    await expect(page.locator('.past-path-line[data-round="2"]')).toHaveCount(2)
  })

  test('shows Jack’s win beside the floating rounds on a narrow screen', async ({ page }) => {
    const history = finishedHistory()
    const final = history.entries.at(-1)!.state
    await restore(page, { ...history, entries: history.entries.map((entry, index) => index === history.cursor
      ? { ...entry, state: { ...final, result: { winner: 'jack', reason: 'Jack escaped.' } } } : entry) })
    await page.setViewportSize({ width: 320, height: 700 })
    await page.goto('/')
    const topbar = page.locator('.floating-map-topbar')
    const winner = topbar.getByRole('status', { name: 'Game winner', exact: true })
    await expect(winner).toHaveText('Jack wins')
    await expect(winner).toBeInViewport()
    await expect(topbar.getByRole('combobox', { name: 'round', exact: true })).toBeInViewport()
    await reviewScreenshot(page, { path: test.info().outputPath('winner-mobile.png') })
  })
})

for (const leaveFrom of ['board', 'saved games'] as const) {
  test(`leaves a completed game from the ${leaveFrom} without confirmation`, async ({ page }) => {
    await restore(page, finishedHistory())
    await page.goto('/')
    const dialogs: string[] = []
    page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss() })
    if (leaveFrom === 'board') {
      await page.getByRole('button', { name: 'Leave+New Game', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'New game', exact: true })).toBeVisible()
    } else {
      await page.getByRole('button', { name: 'Resume game', exact: true }).click()
      await page.getByRole('button', { name: 'Leave', exact: true }).click()
      await expect(page.getByText('No saved games.', { exact: false })).toBeVisible()
    }
    expect(await page.evaluate(key => localStorage.getItem(key), key)).toBeNull()
    expect(dialogs).toEqual([])
  })
}

test('an early finish or older single-snapshot save only offers rounds with recorded paths', async ({ page }) => {
  const state = { ...finishedHistory().entries.at(-1)!.state, round: 1 }
  await restore(page, { entries: [{ state, action: null, counted: false }], cursor: 0, pendingReveal: null })
  await page.addInitScript(() => {
    localStorage.setItem('whitehall-mystery.past-path-round', '3')
    localStorage.setItem('whitehall-mystery.show-past-path', 'true')
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const round = page.getByRole('combobox', { name: 'round', exact: true })
  await expect(round).toHaveValue('all')
  await expect(round.locator('option[value="2"]')).toHaveJSProperty('disabled', true)
  await expect(round.locator('option[value="3"]')).toHaveJSProperty('disabled', true)
  await expect(page.locator('.past-path-line[data-round="1"]')).toHaveCount(2)
  await round.selectOption('1')
  await expect(page.locator('.past-path-step text')).toHaveText(['1', '2'])
  await expect(round).toBeInViewport()
  await reviewScreenshot(page, { path: test.info().outputPath('game-over-mobile.png') })
})
