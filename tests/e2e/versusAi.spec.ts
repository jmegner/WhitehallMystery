import { expect, test, type Page } from '@playwright/test'
import { reviewScreenshot } from './reviewScreenshot'
import { createInitialGame, legalNormalDestinations } from '../../src/game/gameEngine'
import { createGameHistory, currentHistoryState, gameHistoryReducer, type GameHistory, type PlayerView } from '../../src/game/history'
import { normalizeRemoteHistory } from '../../src/game/remoteHistory'
import { holdAiWorker } from './holdAiWorker'

async function savedHistory(page: Page): Promise<GameHistory> {
  return page.evaluate(() => JSON.parse(localStorage.getItem(`whitehall-mystery.saved-game.v1.${localStorage.getItem('whitehall-mystery.active-game.v1')}`)!).history)
}

async function restoreGame(page: Page, history: GameHistory, role: PlayerView) {
  await page.addInitScript(({ history, role }) => {
    const id = 'versus-ai-undo'
    if (localStorage.getItem(`whitehall-mystery.saved-game.v1.${id}`)) return
    localStorage.setItem('whitehall-mystery.saved-games-migrated.v1', 'true')
    localStorage.setItem('whitehall-mystery.active-game.v1', id)
    localStorage.setItem(`whitehall-mystery.saved-game.v1.${id}`, JSON.stringify({ id, mode: 'versus-ai', role, history, startedAt: Date.now(), savedAt: Date.now() }))
  }, { history, role })
}

function jackMoveHistory(moveSlot = 0): GameHistory {
  let history = createGameHistory({ ...createInitialGame(), stage: 'jackMove', currentJack: 33, moveSlot,
    discoveryLocations: [33, 46, 147, 159], reachedDiscoveries: [33], roundTrail: [33],
    investigatorPositions: { yellow: 'FP', blue: 'HP', red: 'HZ' },
    publicRound: { start: 33, moves: [], observations: [] },
  })
  history = gameHistoryReducer(history, { type: 'apply', action: { type: 'selectJackDestination', circleId: legalNormalDestinations(currentHistoryState(history))[0]! } })
  return normalizeRemoteHistory(gameHistoryReducer(history, { type: 'apply', action: { type: 'confirmJackMove' } }))
}

async function start(page: Page, role: 'Jack' | 'Investigator') {
  await page.goto('/')
  await page.getByRole('button', { name: 'New game', exact: true }).click()
  await page.getByRole('button', { name: 'Versus AI', exact: true }).click()
  await page.getByRole('button', { name: `Play as ${role}`, exact: true }).click()
}

test('repeating Jack’s move preserves recorded AI replies through refresh and Redo', async ({ page }) => {
  let completed = jackMoveHistory()
  for (const crossingId of ['FP', 'HP', 'HZ']) {
    completed = gameHistoryReducer(completed, { type: 'apply', action: { type: 'moveInvestigator', crossingId } })
  }
  for (let index = 0; index < 3; index++) {
    completed = normalizeRemoteHistory(gameHistoryReducer(completed, { type: 'apply', action: { type: 'passInspectorAction' } }))
  }
  await restoreGame(page, { ...completed, cursor: 1 }, 'jack')
  let workers = 0
  page.on('worker', () => { workers += 1 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Record move privately' }).click()
  await expect(page.getByRole('heading', { name: 'AI turn paused', exact: true })).toBeVisible()
  expect((await savedHistory(page)).entries).toEqual(completed.entries)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'AI turn paused', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Redo Side', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Jack: Escape in the Night', exact: true })).toBeVisible()
  expect(await savedHistory(page)).toEqual(completed)
  expect(workers).toBe(0)
})

test('repeating an investigator move preserves redo choices without InvAuto replacing them', async ({ page }) => {
  let completed = jackMoveHistory()
  for (const crossingId of ['FP', 'HP']) {
    completed = gameHistoryReducer(completed, { type: 'apply', action: { type: 'moveInvestigator', crossingId } })
  }
  const cursor = completed.cursor
  for (const action of [{ type: 'moveInvestigator', crossingId: 'HZ' }, { type: 'setInspectorActionMode', mode: 'arrest' }] as const) {
    completed = gameHistoryReducer(completed, { type: 'apply', action })
  }
  await restoreGame(page, { ...completed, cursor }, 'investigators')
  await page.goto('/')
  await page.getByLabel('InvAuto', { exact: true }).selectOption('hi')
  await page.getByLabel('Legal red Investigator destinations').getByRole('button', { name: 'HZ', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Clues and Suspicion', exact: true })).toBeVisible()
  const repeated = await savedHistory(page)
  expect(repeated.cursor).toBe(cursor + 1)
  expect(repeated.entries).toEqual(completed.entries)
  await page.reload()
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  expect(await savedHistory(page)).toEqual(completed)
})

test('AI Jack keeps his last Round 1 Coach when a safe Street advance suffices', async ({ page }) => {
  const history = createGameHistory({ ...createInitialGame(), stage: 'jackMove', currentJack: 168, moveSlot: 6,
    discoveryLocations: [9, 77, 129, 161], reachedDiscoveries: [129],
    roundTrail: [129, 126, 181, 183, 185, 186, 168],
    investigatorPositions: { yellow: 'HB', blue: 'GS', red: 'FR' },
    specialRemaining: { coach: 1, alley: 1, boat: 2 },
    publicRound: { start: 129, moves: [], observations: [] },
  })
  await restoreGame(page, history, 'investigators')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move', exact: true })).toBeVisible({ timeout: 15000 })
  const after = currentHistoryState(await savedHistory(page))
  expect(after.currentJack).toBe(145)
  expect(after.moveSlot).toBe(7)
  expect(after.specialRemaining.coach).toBe(1)
  expect(after.publicRound!.moves.at(-1)?.type).toBe('normal')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move', exact: true })).toBeVisible()
  expect(currentHistoryState(await savedHistory(page))).toEqual(after)
})

test('AI Jack coaches to 161 to keep the final Street move to 177 open', async ({ page }) => {
  const history = createGameHistory({ ...createInitialGame(), stage: 'jackMove', round: 3, moveSlot: 1, currentJack: 181,
    discoveryLocations: [34, 77, 129, 177], reachedDiscoveries: [34, 77, 129], roundTrail: [129, 181],
    investigatorPositions: { yellow: 'HS', blue: 'HY', red: 'HR' },
    specialRemaining: { coach: 1, alley: 1, boat: 2 },
    publicRound: { start: 129, moves: [], observations: [] },
  })
  await restoreGame(page, history, 'investigators')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move', exact: true })).toBeVisible({ timeout: 15000 })

  const after = currentHistoryState(await savedHistory(page))
  expect(after.roundTrail).toEqual([129, 181, 163, 161])
  expect(after.moveSlot).toBe(3)
  expect(after.specialRemaining).toEqual({ coach: 0, alley: 1, boat: 2 })
  expect(after.publicRound?.moves.at(-1)).toMatchObject({ type: 'coach', startSlot: 2, endSlot: 3 })
})

for (const { from, goal, reached, type } of [
  { from: 102, goal: 71, reached: [117, 129, 5], type: 'alley' as const },
  { from: 80, goal: 130, reached: [1, 5, 117], type: 'boat' as const },
]) {
  test(`AI Jack uses his last ${type} to keep the final discovery reachable by move 15`, async ({ page }) => {
    const history = createGameHistory({ ...createInitialGame(), stage: 'jackMove', round: 3, moveSlot: 13,
      currentJack: from, discoveryLocations: [...reached, goal], reachedDiscoveries: reached,
      roundTrail: [reached.at(-1)!, from], investigatorPositions: { yellow: 'FP', blue: 'HP', red: 'HZ' },
      specialRemaining: { coach: 0, alley: 0, boat: 0, [type]: 1 },
      publicRound: { start: reached.at(-1)!, moves: [], observations: [] },
    })
    await restoreGame(page, history, 'investigators')
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move', exact: true })).toBeVisible({ timeout: 15000 })
    const after = currentHistoryState(await savedHistory(page))
    expect(after.moveSlot).toBe(14)
    expect(after.specialRemaining[type]).toBe(0)
    expect(after.publicRound!.moves.at(-1)?.type).toBe(type)
    expect(legalNormalDestinations(after)).toContain(goal)
    expect(after.result).toBeNull()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move', exact: true })).toBeVisible()
    expect(currentHistoryState(await savedHistory(page))).toEqual(after)
  })
}

test('Jack has no WaitEnd checkbox and submits directly even with a saved investigator WaitEnd preference', async ({ page }) => {
  let workers = 0
  page.on('worker', () => { workers += 1 })
  await page.addInitScript(() => localStorage.setItem('whitehall-mystery.ai-wait-end', 'true'))
  await start(page, 'Jack')
  await expect(page.getByLabel('WaitEnd', { exact: true })).toHaveCount(0)
  for (const id of [33, 46, 147]) await page.getByLabel(`Location ${id}, selectable`, { exact: true }).click()
  await page.getByLabel('Location 159, selectable', { exact: true }).click({ button: 'middle' })
  const endTurn = page.getByRole('button', { name: 'End turn', exact: true })
  await expect(page.getByRole('heading', { name: 'Jack: Choose the Starting Location' })).toBeVisible({ timeout: 15000 })
  await expect(endTurn).toHaveCount(0)
  expect(workers).toBeGreaterThan(0)
  await page.reload()
  await expect(page.getByLabel('WaitEnd', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Jack: Choose the Starting Location' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('whitehall-mystery.ai-wait-end'))).toBe('true')
  await page.getByLabel('Secret Discovery Locations').getByRole('button', { name: '33', exact: true }).click()
  const destination = await page.getByLabel('Legal Jack destinations').getByRole('button').first().innerText()
  const beforeMove = workers
  await page.getByLabel(`Location ${destination}, selectable`, { exact: true }).click({ button: 'middle' })
  await expect(page.getByRole('heading', { name: /Jack: Escape in the Night|Jack Was Stopped/ })).toBeVisible({ timeout: 15000 })
  await expect(endTurn).toHaveCount(0)
  expect(workers).toBeGreaterThan(beforeMove)
})

test('WaitEnd holds investigator deployment before AI Jack chooses a start', async ({ page }) => {
  await start(page, 'Investigator')
  await expect(page.getByRole('heading', { name: 'Deploy the Yellow Investigator' })).toBeVisible({ timeout: 15000 })
  await page.getByLabel('WaitEnd', { exact: true }).check()
  for (const crossing of ['FP', 'HP', 'HZ']) await page.getByLabel('Available deployment crossings').getByRole('button', { name: crossing, exact: true }).click()
  const endTurn = page.locator('.control-panel').getByRole('button', { name: 'End turn', exact: true })
  await expect(endTurn).toBeVisible()
  expect(currentHistoryState(await savedHistory(page)).stage).toBe('investigatorSetupResult')
  await expect(page.locator('.jack-marker')).toHaveCount(0)
  await page.reload()
  await expect(endTurn).toBeVisible()
  await page.setViewportSize({ width: 390, height: 320 })
  await page.locator('.board-frame').evaluate(board => board.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const floating = page.getByRole('group', { name: 'Floating map controls', exact: true })
  await expect(floating).toHaveCSS('position', 'fixed')
  await expect(floating.getByRole('button', { name: 'End turn', exact: true })).toBeInViewport()
  await floating.getByRole('button', { name: 'Focus blue investigator', exact: true }).click()
  await expect(page.locator('.investigator-piece.blue')).toBeInViewport()
  expect(currentHistoryState(await savedHistory(page)).stage).toBe('investigatorSetupResult')
  await endTurn.click()
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move', exact: true })).toBeVisible({ timeout: 15000 })
  await expect(page.getByLabel('WaitEnd', { exact: true })).toBeChecked()
})

for (const finish of ['InvAuto', 'Rand Side'] as const) {
  test(`WaitEnd stops ${finish} before the AI and keeps review through undo/redo`, async ({ page }) => {
    const history = jackMoveHistory()
    await restoreGame(page, history, 'investigators')
    // A held worker lets the test observe the exact confirmation boundary.
    await holdAiWorker(page)
    let workers = 0
    page.on('worker', () => { workers += 1 })
    await page.goto('/')
    await page.getByLabel('WaitEnd', { exact: true }).check()
    const waitBounds = await page.locator('.wait-end-toggle').boundingBox()
    const autoBounds = await page.locator('.investigator-auto-toggle').boundingBox()
    expect(waitBounds!.x + waitBounds!.width).toBeLessThanOrEqual(autoBounds!.x)
    if (finish === 'InvAuto') {
      await page.getByLabel('InvAuto', { exact: true }).selectOption('hi')
      for (const color of ['yellow', 'blue', 'red']) await page.getByLabel(`Legal ${color} Investigator destinations`).getByRole('button').first().click()
    } else {
      await page.getByRole('button', { name: 'Rand Side', exact: true }).click()
    }
    const endTurn = page.getByRole('button', { name: 'End turn', exact: true })
    await expect(endTurn).toBeVisible()
    const review = await savedHistory(page)
    expect(currentHistoryState(review).stage).toBe('investigatorTurnResult')
    expect(workers).toBe(0)
    await page.getByLabel('Whitehall game board').click({ position: { x: 10, y: 10 } })
    await expect(endTurn).toBeVisible()
    await expect(page.getByRole('button', { name: 'Rand', exact: true })).toBeDisabled()
    await expect(page.locator('.jack-marker')).toHaveCount(0)
    await page.reload()
    await expect(page.getByLabel('WaitEnd', { exact: true })).toBeChecked()
    await expect(endTurn).toBeVisible()
    expect(await savedHistory(page)).toEqual(review)
    expect(workers).toBe(0)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Red Investigator: Clues and Suspicion', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect(endTurn).toBeVisible()
    expect(await savedHistory(page)).toEqual(review)
    expect(workers).toBe(0)
    if (finish === 'InvAuto') await endTurn.click()
    else await page.getByLabel('WaitEnd', { exact: true }).uncheck()
    await expect(page.getByRole('heading', { name: 'AI turn', exact: true })).toBeVisible()
    await expect.poll(() => workers).toBeGreaterThan(0)
    if (finish === 'Rand Side') {
      await page.reload()
      await expect(page.getByLabel('WaitEnd', { exact: true })).not.toBeChecked()
      await expect(page.getByRole('heading', { name: 'AI turn', exact: true })).toBeVisible()
    }
  })
}

test('plays as Jack through AI deployment and a coordinated investigator turn, then resumes', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await start(page, 'Jack')
  await expect(page.getByLabel('Versus AI game')).toContainText('You are Jack')
  for (const id of [33, 46, 147]) await page.getByLabel(`Location ${id}, selectable`, { exact: true }).click()
  await page.getByLabel('Location 159, selectable', { exact: true }).click({ button: 'middle' })
  await expect(page.getByRole('heading', { name: 'Jack: Choose the Starting Location' })).toBeVisible({ timeout: 20000 })
  expect(Object.values(currentHistoryState(await savedHistory(page)).investigatorPositions).sort()).toEqual(['HP', 'JD', 'JH'])
  await page.getByLabel('Secret Discovery Locations').getByRole('button', { name: '33', exact: true }).click()
  await page.getByLabel('Legal Jack destinations').getByRole('button').first().click()
  await page.getByRole('button', { name: 'Record move privately' }).click()
  await expect(page.getByRole('heading', { name: /Jack: Escape in the Night|Jack Was Stopped/ })).toBeVisible({ timeout: 20000 })
  await expect(page.locator('.public-log')).toContainText(/searched|arrest|passed/)
  const completed = await savedHistory(page)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'AI turn paused', exact: true })).toBeVisible()
  const undone = await savedHistory(page)
  expect(undone.cursor).toBeLessThan(completed.cursor)
  expect(undone.entries).toEqual(completed.entries)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'AI turn paused', exact: true })).toBeVisible()
  expect(await savedHistory(page)).toEqual(undone)
  await page.getByRole('button', { name: 'Redo Side', exact: true }).click()
  expect(await savedHistory(page)).toEqual(completed)
  await page.getByRole('button', { name: 'Undo Side', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Resume AI turn', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Resume AI turn', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Jack: Escape in the Night|Jack Was Stopped/ })).toBeVisible({ timeout: 20000 })
  await expect(page.getByLabel('Versus AI game')).toContainText('You are Jack')
  await expect(page.locator('.public-log')).toContainText(/searched|arrest|passed/)
  await page.getByRole('button', { name: 'Resume game', exact: true }).click()
  await page.getByRole('button', { name: /Versus AI · Jack/ }).click()
  await expect(page.getByLabel('Versus AI game')).toBeVisible()
  await reviewScreenshot(page, { path: test.info().outputPath('versus-ai-jack.png'), fullPage: true })
  expect(errors).toEqual([])
})

test('investigator Peek reveals AI Jack only when enabled, persists, and preserves deployment and turns', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await start(page, 'Investigator')
  await expect(page.getByRole('heading', { name: 'Deploy the Yellow Investigator' })).toBeVisible({ timeout: 15000 })
  const peek = page.getByRole('checkbox', { name: 'peek', exact: true })
  await expect(peek).not.toBeChecked()
  await expect(page.getByLabel('Secret Discovery Locations')).toHaveCount(0)
  await page.getByLabel('Available deployment crossings').getByRole('button').first().click()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Deploy the Blue Investigator' })).toBeVisible()
  await page.getByLabel('Available deployment crossings').getByRole('button').first().click()
  await page.getByLabel('Available deployment crossings').getByRole('button').first().click()
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move' })).toBeVisible({ timeout: 15000 })
  await expect(page.getByLabel('Action history controls').getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  const privateMarkers = '.jack-marker, .past-path-line, .private-discovery-marker, .track-location'
  await expect(page.locator(privateMarkers)).toHaveCount(0)
  const beforePeek = await savedHistory(page)
  const state = currentHistoryState(beforePeek)
  await peek.check()
  await expect(page.locator('.jack-marker')).toBeVisible()
  await expect(page.locator('.past-path-line')).toHaveCount(state.roundTrail.length - 1)
  await expect(page.locator('.private-discovery-marker')).toHaveCount(3)
  await expect(page.locator('.track-location')).toHaveText(state.roundTrail.map(String))
  await page.reload()
  await expect(peek).toBeChecked()
  await expect(page.locator('.jack-marker')).toBeVisible()
  await expect(page.locator('.track-location')).toHaveText(state.roundTrail.map(String))
  expect(await savedHistory(page)).toEqual(beforePeek)
  await peek.uncheck()
  await expect(page.locator(privateMarkers)).toHaveCount(0)
  await page.reload()
  await expect(peek).not.toBeChecked()
  await expect(page.locator(privateMarkers)).toHaveCount(0)
  expect(await savedHistory(page)).toEqual(beforePeek)
  await page.getByRole('button', { name: 'Rand Side', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Yellow Investigator: Move|Jack Was Stopped|Jack Escaped/ })).toBeVisible({ timeout: 15000 })
  // Jack can advance two spaces with Coach, or reach the next round.
  await expect.poll(async () => {
    const after = currentHistoryState(await savedHistory(page))
    return after.stage === 'gameOver' || after.round > state.round || after.moveSlot > state.moveSlot
  }, { timeout: 15000 }).toBe(true)
  const afterTurn = await savedHistory(page)
  await page.reload()
  await expect(page.getByLabel('Versus AI game')).toContainText('You are the investigator')
  expect(await savedHistory(page)).toEqual(afterTurn)
  await expect(page.locator('.public-log')).toContainText(`M${currentHistoryState(afterTurn).moveSlot}:`)
  await reviewScreenshot(page, { path: test.info().outputPath('versus-ai-investigator.png'), fullPage: true })
  expect(errors).toEqual([])
})

test('investigator AI advances distant pieces toward future actions in the 36 opening', async ({ page }) => {
  const positions = { yellow: 'FP', blue: 'JD', red: 'JH' }
  const history = createGameHistory({ ...createInitialGame(), stage: 'investigatorMove', currentJack: 37,
    moveSlot: 1, discoveryLocations: [36, 46, 147, 159], reachedDiscoveries: [36], roundTrail: [36, 37],
    investigatorPositions: positions,
    publicLog: ['M0: Jack began the hunt at Discovery Location 36.', 'M1: Jack advanced to move 1.'],
    publicRound: { start: 36, observations: [], moves: [
      { type: 'normal', startSlot: 1, endSlot: 1, investigatorPositions: positions },
    ] },
  })
  await restoreGame(page, history, 'jack')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Jack: Escape in the Night', exact: true })).toBeVisible({ timeout: 15000 })
  const completed = await savedHistory(page)
  const moved = currentHistoryState(completed).investigatorPositions
  for (const color of ['yellow', 'blue', 'red'] as const) {
    expect(moved[color]).not.toBe(positions[color])
    await expect(page.locator('.public-log')).toContainText(`${color} moved ${positions[color]}→${moved[color]}.`)
  }
  await expect(page.locator('.public-log')).toContainText(/blue (searched|attempted an arrest)/)
  await page.reload()
  expect(await savedHistory(page)).toEqual(completed)
})

test('Jack AI revisiting revealed discovery 54 keeps Round 2 and its existing move count', async ({ page }) => {
  const positions = { yellow: 'FP', blue: 'HP', red: 'HZ' }
  const history = createGameHistory({ ...createInitialGame(), stage: 'investigatorAction', activeInvestigator: 2,
    inspectorActionMode: 'search',
    round: 2, moveSlot: 2, currentJack: 54, discoveryLocations: [5, 54, 130, 139],
    reachedDiscoveries: [5, 54], roundTrail: [54, 33, 54], investigatorPositions: positions,
    publicLog: ['M4: Jack reached Discovery Location 54.', 'M0: Round 2 begins from 54.',
      'M1: Jack advanced to move 1.', 'M2: Jack advanced to move 2.'],
    publicRound: { start: 54, observations: [], moves: [1, 2].map(slot => ({
      type: 'normal', startSlot: slot, endSlot: slot, investigatorPositions: positions,
    })) },
  })
  await restoreGame(page, history, 'investigators')
  await page.goto('/')
  await page.getByRole('button', { name: 'Pass', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move', exact: true })).toBeVisible({ timeout: 15000 })
  const completed = await savedHistory(page)
  const state = currentHistoryState(completed)
  expect(state.round).toBe(2)
  expect(state.moveSlot).toBeGreaterThan(2) // Coach can consume two slots.
  expect(state.reachedDiscoveries).toEqual([5, 54])
  expect(state.publicLog.filter(line => line.includes('reached Discovery Location 54'))).toHaveLength(1)
  expect(state.publicLog.filter(line => line.includes('Round 2 begins'))).toHaveLength(1)
  await expect(page.locator('.track-heading strong')).toHaveText(`Round 2 · Move ${state.moveSlot} · vs AI`)
  await page.reload()
  await expect(page.locator('.track-heading strong')).toHaveText(`Round 2 · Move ${state.moveSlot} · vs AI`)
  expect(await savedHistory(page)).toEqual(completed)
})

test('restarts a pending AI turn on reload and does not overwrite another saved game', async ({ page }) => {
  const history = createGameHistory(createInitialGame())
  await page.addInitScript(history => {
    const id = 'versus-ai-recovery'
    localStorage.setItem('whitehall-mystery.saved-games-migrated.v1', 'true')
    localStorage.setItem('whitehall-mystery.active-game.v1', id)
    localStorage.setItem(`whitehall-mystery.saved-game.v1.${id}`, JSON.stringify({ id, mode: 'versus-ai', role: 'investigators', history, startedAt: Date.now(), savedAt: Date.now() }))
  }, history)
  await page.goto('/')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Deploy the Yellow Investigator' })).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'New game', exact: true }).click()
  await page.getByRole('button', { name: 'Same device', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Jack: Plan the Crime' })).toBeVisible()
  await page.getByRole('button', { name: 'Resume game', exact: true }).click()
  await page.getByRole('button', { name: /Versus AI · Investigator/ }).click()
  await expect(page.getByRole('heading', { name: 'Deploy the Yellow Investigator' })).toBeVisible()
})

test('a saved AI turn makes the same randomized decision after refresh', async ({ page }) => {
  const history = createGameHistory({ ...createInitialGame(), stage: 'jackMove', currentJack: 1,
    discoveryLocations: [1, 46, 147, 159], reachedDiscoveries: [1], roundTrail: [1],
    investigatorPositions: { yellow: 'FP', blue: 'HP', red: 'HZ' },
    publicRound: { start: 1, moves: [], observations: [] },
  })
  // Every navigation restores the same pending turn, simulating interruption
  // before the worker saved its reply rather than rolling back a human action.
  await page.addInitScript(history => {
    const id = 'versus-ai-repeatable-turn'
    localStorage.setItem('whitehall-mystery.saved-games-migrated.v1', 'true')
    localStorage.setItem('whitehall-mystery.active-game.v1', id)
    localStorage.setItem(`whitehall-mystery.saved-game.v1.${id}`, JSON.stringify({ id, mode: 'versus-ai', role: 'investigators', history, startedAt: Date.now(), savedAt: Date.now() }))
  }, history)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move' })).toBeVisible({ timeout: 15000 })
  const first = await page.evaluate(() => JSON.parse(localStorage.getItem('whitehall-mystery.saved-game.v1.versus-ai-repeatable-turn')!).history)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Yellow Investigator: Move' })).toBeVisible({ timeout: 15000 })
  const restored = await page.evaluate(() => JSON.parse(localStorage.getItem('whitehall-mystery.saved-game.v1.versus-ai-repeatable-turn')!).history)
  expect(restored).toEqual(first)
})

for (const role of ['jack', 'investigators'] as const) {
  test(`${role} can undo a finished game, persist the rewind, and redo without confirmation`, async ({ page }) => {
    const history = jackMoveHistory(14)
    expect(currentHistoryState(history).stage).toBe('gameOver')
    await restoreGame(page, history, role)
    const dialogs: string[] = []
    page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss() })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Jack Was Stopped' })).toBeVisible()
    await page.getByRole('checkbox', { name: 'past', exact: true }).check()
    await expect(page.getByRole('combobox', { name: 'round', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.getByRole('heading', { name: role === 'jack' ? 'Jack: Escape in the Night' : 'AI turn paused', exact: true })).toBeVisible()
    const undone = await savedHistory(page)
    expect(undone.cursor).toBe(history.cursor - 1)
    await page.reload()
    await expect(page.getByRole('heading', { name: role === 'jack' ? 'Jack: Escape in the Night' : 'AI turn paused', exact: true })).toBeVisible()
    expect(await savedHistory(page)).toEqual(undone)
    await expect(page.getByText('Revealed action recap', { exact: true })).toHaveCount(0)
    if (role === 'investigators') {
      await expect(page.locator('.past-path-line')).toHaveCount(0)
      await expect(page.getByLabel('Secret Discovery Locations')).toHaveCount(0)
    }
    await page.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Jack Was Stopped' })).toBeVisible()
    expect(await savedHistory(page)).toEqual(history)
    await page.getByRole('button', { name: 'Undo Side', exact: true }).click()
    expect((await savedHistory(page)).cursor).toBe(0)
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
    expect(dialogs).toEqual([])
  })
}

test('undo during AI computation cancels the worker and persists the human decision', async ({ page }) => {
  const history = jackMoveHistory()
  await restoreGame(page, history, 'jack')
  // Hold computation pending so cancellation is independent of machine speed.
  await holdAiWorker(page)
  const workerStarted = page.waitForEvent('worker')
  await page.goto('/')
  const worker = await workerStarted
  await expect(page.getByRole('heading', { name: 'AI turn', exact: true })).toBeVisible()
  const workerClosed = worker.waitForEvent('close')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await workerClosed
  await expect(page.getByRole('heading', { name: 'Jack: Escape in the Night', exact: true })).toBeVisible()
  const undone = await savedHistory(page)
  expect(undone.cursor).toBe(1)
  expect(undone.entries).toEqual(history.entries)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Jack: Escape in the Night', exact: true })).toBeVisible()
  expect(await savedHistory(page)).toEqual(undone)
})
