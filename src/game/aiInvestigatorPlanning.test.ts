import { expect, test } from 'vitest'
import { investigatorAction, planInvestigatorMoves } from './aiInvestigators'
import { InvestigatorPlanning } from './aiInvestigatorPlanning'
import { createInvestigatorBelief, locationBit } from './aiInvestigatorBelief'
import { easyDiscoveryScenarios } from './aiDiscoveries'
import { createInvestigatorWeights, viableJackLocations } from './aiInvestigatorWeights'
import { createInitialGame, gameReducer, legalInvestigatorDestinations, legalNormalDestinations } from './gameEngine'
import { possibleJackLocations, possibleJackSearchOutcomes, type SearchOutcome } from './inference'
import { adjacentCirclesForCrossing, alleyDestinations, circlesById, crossings, crossingsById, reachableCrossings } from './mapData'
import { nextStreetLocations } from './investigatorTactics'
import { INVESTIGATOR_ORDER, type GameState, type PublicRoundEvidence } from './types'

// Public evidence from review-2, before the old AI left Red at DG to repeat
// 34/15/33 while Jack's Coach could have carried him toward NE discoveries.
function eastwardCoach(): GameState {
  const observations: PublicRoundEvidence['observations'] = []
  for (const [afterMove, ids] of [[1, [73, 72]], [2, [56, 39, 52, 71, 55, 54, 53]], [3, [41, 33, 15, 34]]] as const) {
    for (const circleId of ids) observations.push({ kind: 'clue', circleId, found: false, afterMove, investigator: 'red' })
  }
  observations.push({ kind: 'clue', circleId: 21, found: true, afterMove: 3, investigator: 'yellow' })
  const priorPositions = [
    { yellow: 'JH', blue: 'FP', red: 'JD' }, { yellow: 'JM', blue: 'FC', red: 'DQ' },
    { yellow: 'JS', blue: 'DT', red: 'DM' }, { yellow: 'CH', blue: 'DL', red: 'DG' },
  ]
  return { ...createInitialGame(), stage: 'investigatorMove', moveSlot: 5, reachedDiscoveries: [35], clueLocations: [21],
    investigatorPositions: priorPositions[3]!, specialRemaining: { alley: 2, boat: 2, coach: 1 }, publicRound: {
      start: 35, observations, moves: priorPositions.map((investigatorPositions, index) => ({
        type: index === 3 ? 'coach' : 'normal', startSlot: index + 1, endSlot: index === 3 ? 5 : index + 1, investigatorPositions,
      })),
    } }
}

test('intercepts eastward routes instead of keeping the whole team checking the rear', () => {
  const state = eastwardCoach()
  const plan = planInvestigatorMoves(state, () => 0.5)
  let moved = state
  for (const color of INVESTIGATOR_ORDER) {
    expect(legalInvestigatorDestinations(moved)).toContain(plan[color])
    moved = gameReducer(moved, { type: 'moveInvestigator', crossingId: plan[color]! })
    expect(crossingsById.get(plan[color]!)!.x).toBeGreaterThan(crossingsById.get(state.investigatorPositions[color]!)!.x)
  }
})

test('scores interception as a primary objective even without any immediate searches', () => {
  const state = eastwardCoach()
  const weights = createInvestigatorWeights(state)!
  const planner = new InvestigatorPlanning(state, weights, possibleJackSearchOutcomes(state.publicRound),
    viableJackLocations(possibleJackLocations(state.publicRound), weights))
  const east = { yellow: 'CJ', blue: 'DD', red: 'CG' }
  const rear = { yellow: 'BW', blue: 'DM', red: 'DG' }
  expect(planner.forPositions(east).expectedScore([])).toBeLessThan(planner.forPositions(rear).expectedScore([]))
})

test('actual actions and hypothetical layout scores use only public information', () => {
  const positions = { yellow: 'DG', blue: 'DT', red: 'CG' }
  const opening: GameState = { ...createInitialGame(), stage: 'jackMove', currentJack: 33, roundTrail: [33],
    discoveryLocations: [33, 46, 147, 159], reachedDiscoveries: [33], investigatorPositions: positions,
    publicRound: { start: 33, moves: [], observations: [] } }
  const [first, second] = legalNormalDestinations(opening)
  const after = (circleId: number) => {
    let state = gameReducer(opening, { type: 'selectJackDestination', circleId })
    state = gameReducer(state, { type: 'confirmJackMove' })
    state = gameReducer(state, { type: 'continueHandoff' })
    for (const crossingId of Object.values(positions)) state = gameReducer(state, { type: 'moveInvestigator', crossingId })
    return state
  }
  const state = after(first!)
  const changed = after(second!)
  expect(state.currentJack).not.toBe(changed.currentJack)
  expect(state.publicRound).toEqual(changed.publicRound)
  expect(investigatorAction(state)).toEqual(investigatorAction(changed))
  const forecast = (view: GameState) => {
    const weights = createInvestigatorWeights(view)!
    const planner = new InvestigatorPlanning(view, weights, possibleJackSearchOutcomes(view.publicRound),
      viableJackLocations(possibleJackLocations(view.publicRound), weights))
    return planner.forPositions(positions).expectedScore(Object.values(positions).map(adjacentCirclesForCrossing))
  }
  expect(forecast(state)).toBe(forecast(changed))
})

function actionFixture(entries: Array<{ position: number; probability: number; clue?: number }>,
  outcomes: Map<number, SearchOutcome>, activeInvestigator: number, red?: string) {
  const state: GameState = { ...eastwardCoach(), stage: 'investigatorAction', activeInvestigator,
    investigatorPositions: red ? { red } : {} }
  const planning = new InvestigatorPlanning(state, createInvestigatorWeights(state)!, outcomes, new Set(entries.map(entry => entry.position)))
  planning.belief.histories.splice(0, planning.belief.histories.length, ...entries.map(({ position, probability, clue }) => ({
    position, goal: 0, probability, visited: locationBit(position) | (clue ? locationBit(clue) : 0n),
  })))
  return planning
}

test('chooses a likely arrest over a rare singleton-positive search', () => {
  const outcomes = new Map([[22, { ifYes: new Set([54]), ifNo: new Set([73, 71]), positiveMeansJackIsThereNow: false }]])
  const planning = actionFixture([{ position: 73, probability: 0.85 }, { position: 71, probability: 0.14 },
    { position: 54, probability: 0.01, clue: 22 }], outcomes, 2)
  expect(planning.forPositions({}).chooseAction([22, 73])).toEqual({ type: 'arrest', id: 73 })
})

test('searches to distinguish two stronger arrest targets for the next investigator', () => {
  const red = crossings.find(crossing => [36, 37].every(id => adjacentCirclesForCrossing(crossing.id).includes(id)))!.id
  const outcomes = new Map([[23, { ifYes: new Set([36]), ifNo: new Set([37, 130]), positiveMeansJackIsThereNow: false }]])
  const planning = actionFixture([{ position: 36, probability: 0.48, clue: 23 }, { position: 37, probability: 0.48 },
    { position: 130, probability: 0.04 }], outcomes, 1, red)
  expect(planning.forPositions({ red }).chooseAction([23, 130])).toEqual({ type: 'search', id: 23 })
  planning.state.checkedThisAction = [23]
  expect(planning.forPositions({ red }).chooseAction([23, 130])).toEqual({ type: 'pass' })
})

test('ignores doomed forecast branches but retains a finite special rescue and a pending discovery', () => {
  const state: GameState = { ...createInitialGame(), stage: 'investigatorMove', moveSlot: 13,
    reachedDiscoveries: [117, 129, 5], specialRemaining: { alley: 0, boat: 0, coach: 0 },
    publicRound: { start: 5, observations: [], moves: [{ type: 'normal', startSlot: 13, endSlot: 13,
      investigatorPositions: { yellow: 'FP', blue: 'HP', red: 'HZ' } }] } }
  const score = (state: GameState, id: number) => {
    const planner = new InvestigatorPlanning(state, createInvestigatorWeights(state)!, new Map(), new Set([id]))
    return planner.forPositions({}).score([{ position: id, goal: 0, probability: 1, visited: locationBit(id) }])
  }
  expect(score(state, 102)).toBe(0) // Three Street slots needed, only two remain.
  expect(score({ ...state, specialRemaining: { alley: 1, boat: 0, coach: 0 } }, 102)).toBeGreaterThan(0)
  expect(score({ ...state, specialRemaining: { alley: 0, boat: 0, coach: 1 } }, 102)).toBe(0)
  expect(score({ ...state, moveSlot: 15 }, 1)).toBeGreaterThan(0) // Possible NW discovery awaiting reveal.
  expect(score({ ...state, moveSlot: 15, publicRound: { ...state.publicRound!, moves: [
    { ...state.publicRound!.moves[0]!, type: 'alley' },
  ] } }, 1)).toBe(0) // A special arrival cannot end the round.
})

test('gives a useful Alley some forecast mass while Street replies remain legal', () => {
  const from = 102
  const street = nextStreetLocations(new Set([from]), {})
  const crossing = crossings.find(({ id }) => nextStreetLocations(new Set([from]), { yellow: id }).size > 0 &&
    [...reachableCrossings(id, 2)].flatMap(adjacentCirclesForCrossing).some(circle => street.has(circle)))!
  const positions = { yellow: crossing.id }
  const base = { ...eastwardCoach(), moveSlot: 5, specialRemaining: { alley: 1, boat: 0, coach: 0 } }
  const forecast = (state: GameState) => new InvestigatorPlanning(state, createInvestigatorWeights(state)!, new Map(), new Set([from]))
    .forPositions(positions).forecast(from, 0).next
  const withAlley = forecast(base)
  const spent = forecast({ ...base, specialRemaining: { ...base.specialRemaining, alley: 0 } })
  expect([...alleyDestinations.get(from)!].some(id => !street.has(id) && (withAlley.get(id) ?? 0) > 0 && !spent.has(id))).toBe(true)
  expect([...street].some(id => (withAlley.get(id) ?? 0) > 0)).toBe(true)
  expect([...withAlley.values()].reduce((sum, mass) => sum + mass, 0)).toBeCloseTo(1)
  expect(forecast(base)).toEqual(withAlley)
})

test('treats a final discovery awaiting reveal on move 15 as an absorbing escape after investigator actions', () => {
  const previous = eastwardCoach()
  const state: GameState = { ...previous, moveSlot: 15, reachedDiscoveries: [117, 129, 5], publicRound: {
    start: 5, moves: [{ ...previous.publicRound!.moves[0]!, startSlot: 15, endSlot: 15 }], observations: [],
  } }
  const plan = new InvestigatorPlanning(state, createInvestigatorWeights(state)!, new Map(), new Set([1]))
  const forecast = plan.forPositions({}).forecast(1, 0)
  expect(forecast.next.size).toBe(0)
  expect(forecast.interception).toBeGreaterThan(0)
})

test('hypothetical reveals update other quadrants through complete discovery sets', () => {
  const state = { ...eastwardCoach(), moveSlot: 0, publicRound: { start: 35, moves: [], observations: [] } }
  const weights = createInvestigatorWeights(state)!
  const { discoveryPrior } = createInvestigatorBelief(state, weights)
  const before = discoveryPrior([])
  const after = discoveryPrior([60])
  expect(after.has(60)).toBe(false)
  expect(after.has(61)).toBe(false)
  expect(after.get(148)).not.toBeCloseTo(before.get(148)!, 5)
  const afterTwo = discoveryPrior([60, 148])
  expect(afterTwo.has(148)).toBe(false)
  expect(afterTwo.has(60)).toBe(false)
  expect([...afterTwo.values()].reduce((sum, mass) => sum + mass, 0)).toBeCloseTo(1)

  // Even a reveal impossible under the Easy sampler leaves the human-set
  // component alive for each legal location in the remaining quadrants.
  const inEasy = new Set(easyDiscoveryScenarios().filter(scenario => scenario.ids.includes(35)).flatMap(scenario => scenario.ids))
  const outsideEasy = [...weights.targets].find(id => !inEasy.has(id))!
  const fallback = discoveryPrior([outsideEasy])
  const quadrant = circlesById.get(outsideEasy)!.quadrant
  expect([...fallback.keys()]).toEqual([...before.keys()].filter(id => circlesById.get(id)!.quadrant !== quadrant))
  expect([...fallback.values()].every(mass => Number.isFinite(mass) && mass > 0)).toBe(true)
  expect([...fallback.values()].reduce((sum, mass) => sum + mass, 0)).toBeCloseTo(2)
})
