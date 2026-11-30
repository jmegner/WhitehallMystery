import { gameReducer, legalJackDestinations, legalNormalDestinations } from './gameEngine'
import { adjacentCirclesForCrossing, circlesById, crossings, jackTransitions, reachableCrossings } from './mapData'
import type { GameAction, GameState, JackMoveType, PublicMoveEvidence } from './types'
import { randomChoice } from './aiRandom'
import { jackEscapeForecast } from './aiJackLookahead'
import { minimumDiscoveryMoves } from './aiDiscoveryDistance'
import { JACK_PROGRESS_WEIGHT, JACK_THREAT_WEIGHT, jackPacePenalty, jackSpecialCost } from './aiJackScoring'
import { evidenceAfterMove, possibleJackLocations } from './inference'
import { createInvestigatorWeights, viableJackLocations } from './aiInvestigatorWeights'
import { investigatorEndpointBelief } from './aiInvestigatorBelief'
import type { InvestigatorKnowledge } from './investigatorTactics'

export interface JackPlan { type: JackMoveType; path: number[]; score: number }
export const JACK_TIE_MARGIN = 0.5

function distancesTo(targets: number[]): Map<number, number> {
  const distances = new Map(targets.map(id => [id, 0]))
  const queue = [...targets]
  for (let i = 0; i < queue.length; i += 1) {
    const from = queue[i]!
    for (const to of jackTransitions.get(from)?.keys() ?? []) {
      if (distances.has(to)) continue
      distances.set(to, distances.get(from)! + 1)
      queue.push(to)
    }
  }
  return distances
}

export function jackArrestPressure(state: Pick<GameState, 'publicRound' | 'investigatorPositions' |
  'reachedDiscoveries' | 'moveSlot' | 'specialRemaining'>) {
  const occupied = new Set(Object.values(state.investigatorPositions))
  const reach = [...occupied].map(start => new Set([...reachableCrossings(start, 2)]
    .filter(id => id === start || !occupied.has(id)).flatMap(adjacentCirclesForCrossing)))
  const byType = new Map<JackMoveType, Map<number, number>>()
  const at = (type: JackMoveType, destination: number): number => {
    if (!reach.some(ids => ids.has(destination))) return 0
    let informed = byType.get(type)
    if (!informed) {
      const positions = state.investigatorPositions as PublicMoveEvidence['investigatorPositions']
      const evidence = evidenceAfterMove(state.publicRound, type, positions, state.moveSlot)
      const forecast: InvestigatorKnowledge = { stage: 'investigatorMove', activeInvestigator: 0,
        clueLocations: [], checkedThisAction: [], inspectorActionMode: 'choose', investigatorPositions: positions,
        publicRound: evidence, reachedDiscoveries: state.reachedDiscoveries,
        moveSlot: state.moveSlot + (type === 'coach' ? 2 : 1), specialRemaining: { ...state.specialRemaining } }
      if (type !== 'normal') forecast.specialRemaining[type] -= 1
      // The hypothetical investigators know the move type and public evidence,
      // then have to choose among plausible arrest locations in their reach.
      const weights = createInvestigatorWeights(forecast)
      const support = viableJackLocations(possibleJackLocations(evidence), weights)
      const posterior = weights ? investigatorEndpointBelief(forecast, weights) : new Map<number, number>()
      informed = new Map()
      for (const ids of reach) {
        const alternatives = [...support].filter(id => ids.has(id))
        const total = alternatives.reduce((sum, id) => sum + (posterior.get(id) ?? 0), 0)
        for (const id of alternatives) {
          const uniform = 1 / alternatives.length
          const share = total ? 0.8 * (posterior.get(id) ?? 0) / total + 0.2 * uniform : uniform
          const pressure = 0.50 + 0.50 * Math.sqrt(share)
          informed.set(id, (informed.get(id) ?? 0) + pressure)
        }
      }
      byType.set(type, informed)
    }
    // Retain conservative geometric pressure, including when evidence or the
    // lightweight opponent model does not cover a candidate.
    return informed.get(destination) ?? reach.filter(ids => ids.has(destination)).length
  }
  return { at, covers: (id: number) => reach.some(ids => ids.has(id)) }
}

function bestJackMoves(state: GameState): JackPlan[] {
  const targets = state.discoveryLocations.filter(id => !state.reachedDiscoveries.includes(id))
  const distances = distancesTo(targets)
  const minimumMoves = minimumDiscoveryMoves(new Set(targets), state.specialRemaining, true)
  const arrestPressure = jackArrestPressure(state)
  const candidates: JackPlan[] = []
  const timelyCandidates: JackPlan[] = []
  const consider = (type: JackMoveType, path: number[]) => {
    const destination = path.at(-1)!
    const cost = type === 'coach' ? 2 : 1
    const distance = distances.get(destination) ?? 100
    const remaining = 15 - state.moveSlot - cost
    const exits = legalNormalDestinations(state, destination)
    const safeExits = exits.filter(id => !arrestPressure.covers(id)).length
    const adjacentCrossings = crossings.filter(crossing => adjacentCirclesForCrossing(crossing.id).includes(destination)).length
    const visits = state.roundTrail.slice(-6).filter(id => id === destination).length
    const urgency = Math.max(0, 7 - remaining)
    const alley = state.specialRemaining.alley - (type === 'alley' ? 1 : 0)
    const boat = state.specialRemaining.boat - (type === 'boat' ? 1 : 0)
    const required = distance === 0 ? 0 : minimumMoves[alley]![boat]!.get(destination)!
    // Arrest range is a risk, not a certain arrest. Balance it against progress
    // and route slack rather than repeatedly retreating until escape is too late.
    // Charge Coach's extra slot as well as its token, even early in the round.
    const score = -arrestPressure.at(type, destination) * JACK_THREAT_WEIGHT
      - (exits.length === 0 ? 250 : 0) + Math.min(exits.length, 12) * 0.8
      + safeExits * 1.5 + adjacentCrossings * 1.5
      - (distance + cost - 1) * (JACK_PROGRESS_WEIGHT + urgency * 3) + (distance === 0 ? 35 : 0)
      - visits * 8 - jackSpecialCost(type, state.round, type === 'normal' ? 0 : state.specialRemaining[type])
      - (distance === 0 ? 0 : jackPacePenalty(distance, remaining))
      - (required > remaining ? 1000 + (required - remaining) * 100 : 0)
    const plan = { type, path, score }
    candidates.push(plan)
    if (required <= remaining) timelyCandidates.push(plan)
  }
  for (const type of ['normal', 'alley', 'boat', 'coach'] as const) {
    const planning = { ...state, jackMoveSelection: { type, path: [] } }
    for (const first of legalJackDestinations(planning)) {
      if (type !== 'coach') consider(type, [first])
      else for (const second of legalJackDestinations({ ...planning, jackMoveSelection: { type, path: [first] } })) consider(type, [first, second])
    }
  }
  let bestScore = -Infinity
  const rated: JackPlan[] = []
  const penalties = new Map<string, number>()
  // A safe-looking retreat must never outrank a route that can still finish.
  // Keep a legal fallback for positions that are already beyond rescue.
  const eligible = timelyCandidates.length ? timelyCandidates : candidates
  for (const candidate of eligible.sort((a, b) => b.score - a.score)) {
    // Lookahead only subtracts risk, so lower base scores cannot overtake this
    // bound. Avoid expensive forecasts for moves already clearly inferior.
    if (candidate.score < bestScore - JACK_TIE_MARGIN) break
    const destination = candidate.path.at(-1)!
    const key = `${candidate.type}:${destination}`
    let penalty = penalties.get(key)
    if (penalty === undefined) {
      const discovered = targets.includes(destination)
      const wins = discovered && targets.length === 1
      if (wins) penalty = 0
      else {
        const specialRemaining = { ...state.specialRemaining }
        if (candidate.type !== 'normal') specialRemaining[candidate.type] -= 1
        const next: GameState = { ...state, currentJack: destination, specialRemaining,
          round: state.round + (discovered ? 1 : 0),
          moveSlot: discovered ? 0 : state.moveSlot + (candidate.type === 'coach' ? 2 : 1),
          reachedDiscoveries: discovered ? [...state.reachedDiscoveries, destination] : state.reachedDiscoveries,
          jackMoveSelection: { type: 'normal', path: [] } }
        const forecast = jackEscapeForecast(next)
        penalty = forecast.minimumLegalExits === 0 ? 80 : forecast.minimumSafeExits === 0 ? 24
          : 3 * Math.max(0, 2 - forecast.minimumSafeExits) + 2 * Math.max(0, 2 - forecast.minimumStreetExits)
      }
      penalties.set(key, penalty)
    }
    const plan = { ...candidate, score: candidate.score - penalty }
    bestScore = Math.max(bestScore, plan.score)
    rated.push(plan)
  }
  return rated.filter(plan => plan.score >= bestScore - JACK_TIE_MARGIN).sort((a, b) => b.score - a.score)
}

export function chooseJackMove(state: GameState, random = Math.random): JackPlan | null {
  return randomChoice(bestJackMoves(state), random) ?? null
}

export function chooseJackStart(state: GameState, random = Math.random): number {
  const starts: Array<{ id: number; score: number }> = []
  for (const id of state.discoveryLocations) {
    if (!circlesById.has(id)) continue
    const started = gameReducer(state, { type: 'chooseJackStart', circleId: id })
    const plan = bestJackMoves(started)[0]
    if (plan) starts.push({ id, score: plan.score })
  }
  const best = Math.max(...starts.map(start => start.score))
  return randomChoice(starts.filter(start => best - start.score < 1e-9), random)?.id ?? state.discoveryLocations[0]!
}

export function jackMoveActions(state: GameState, random = Math.random): GameAction[] {
  const plan = chooseJackMove(state, random)
  if (!plan) return []
  return [
    // Undo can resume halfway through a Coach route. Clear that draft before
    // selecting a new route, even when the AI chooses Coach again.
    ...(state.jackMoveSelection.type === 'coach' && state.jackMoveSelection.path.length > 0
      ? [{ type: 'setJackMoveType' as const, moveType: 'normal' as const }] : []),
    { type: 'setJackMoveType', moveType: plan.type },
    ...plan.path.map(circleId => ({ type: 'selectJackDestination' as const, circleId })),
    { type: 'confirmJackMove' },
  ]
}
