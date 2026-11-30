import { publicMovementPaths, type SearchOutcome } from './inference'
import { INVESTIGATOR_ORDER, type InvestigatorColor, type JackMoveType } from './types'
import { coveringArrests, intersection, type InvestigatorKnowledge, type InvestigatorTargets, type Positions } from './investigatorTactics'
import { beliefLocations, createInvestigatorBelief, locationBit, publicMove, routePolicy, type BeliefHistory, type InvestigatorBelief } from './aiInvestigatorBelief'
import type { InvestigatorWeights } from './aiInvestigatorWeights'
import { distanceToCircle } from './aiInvestigatorGeometry'
import { adjacentCirclesForCrossing } from './mapData'

interface Forecast { next: Map<number, number>; interception: number }
interface Route {
  position: number; remaining: number; alley: number; boat: number; coach: number; reveals: readonly number[]
}
interface Reply extends Route { discoveryChance: number; viableWithoutDiscovery: boolean; mass: number }
interface Scenario { histories: BeliefHistory[]; possible: Set<number>; resolved: Set<number> }
type Action = { type: 'arrest' | 'search'; id: number } | { type: 'pass' }
type Special = Exclude<JackMoveType, 'normal'>
const specialPaths = { alley: new Map<number, number[][]>(), boat: new Map<number, number[][]>(), coach: new Map<number, number[][]>() }

function specialPathsFrom(id: number, type: Special): number[][] {
  const cache = specialPaths[type]
  let paths = cache.get(id)
  if (!paths) {
    // Forecasts evaluate endpoint interception. Historical clue inference
    // still uses every distinct Coach path, including its intermediate visit.
    paths = [...new Map(publicMovementPaths(id, publicMove(type, {})).map(path => [path.at(-1)!, path])).values()]
    cache.set(id, paths)
  }
  return paths
}

export class InvestigatorPlanning {
  readonly belief: InvestigatorBelief
  readonly state: InvestigatorKnowledge
  readonly weights: InvestigatorWeights
  readonly outcomes: Map<number, SearchOutcome>
  readonly possible: Set<number>
  constructor(state: InvestigatorKnowledge, weights: InvestigatorWeights,
    outcomes: Map<number, SearchOutcome>, possible: Set<number>) {
    this.state = state
    this.weights = weights
    this.outcomes = outcomes
    this.possible = possible
    this.belief = createInvestigatorBelief(state, weights)
  }

  forPositions(positions: Positions, includeSecondPly = true) {
    const { weights, belief, outcomes } = this
    const policy = routePolicy(positions, belief.goals)
    const discoveryPrior = belief.discoveryPrior([])
    const forecastCache = new Map<string, Forecast>()
    const streetPathsCache = new Map<number, number[][]>()
    const responseCache = new Map<string, number>()
    const transitionCache = new Map<string, Reply[]>()
    const continuationCache = new Map<Reply[], number>()
    const starts = Object.values(positions)
    const responseCost = (id: number, turn: number) => {
      const key = `${id}/${turn}`
      const cached = responseCache.get(key)
      if (cached !== undefined) return cached
      const distances = starts.map(start => distanceToCircle.get(start)?.get(id) ?? 30).sort((a, b) => a - b)
      const late = (distance: number) => 1 - 2 ** -Math.max(0, Math.ceil(distance / 2) - turn)
      // Credit the nearest responder most, with smaller rewards for backup.
      const value = late(distances[0] ?? 30) + 0.15 * late(distances[1] ?? 30) + 0.03 * late(distances[2] ?? 30) +
        distances.reduce((sum, distance, index) => sum + distance * [0.012, 0.002, 0.001][index]!, 0)
      responseCache.set(key, value)
      return value
    }
    const pathsFrom = (id: number, type: JackMoveType) => {
      if (type !== 'normal') return specialPathsFrom(id, type)
      let paths = streetPathsCache.get(id)
      if (!paths) { paths = publicMovementPaths(id, publicMove(type, positions)); streetPathsCache.set(id, paths) }
      return paths
    }
    const advance = (route: Route, goal: number, voluntarySpecials: boolean): Reply[] => {
      const key = `${route.position}/${goal}/${route.remaining}/${route.alley}/${route.boat}/${route.coach}/${route.reveals.join(',')}/${Number(voluntarySpecials)}`
      const cached = transitionCache.get(key)
      if (cached) return cached
      const discoveries = route.reveals.length ? belief.discoveryPrior(route.reveals) : discoveryPrior
      const options = (type: JackMoveType) => pathsFrom(route.position, type).flatMap(path => {
        if (type !== 'normal' && route[type] < 1) return []
        const remaining = route.remaining - (type === 'coach' ? 2 : 1)
        const position = path.at(-1)!
        const alley = route.alley - Number(type === 'alley'), boat = route.boat - Number(type === 'boat')
        const discoveryChance = type === 'normal' ? discoveries.get(position) ?? 0 : 0
        const viableWithoutDiscovery = remaining > 0 && weights.minimumDiscoveryMoves(position, alley, boat) <= remaining
        if (remaining < 0 || (!discoveryChance && !viableWithoutDiscovery)) return []
        return [{ path, position, remaining, alley, boat, discoveryChance, viableWithoutDiscovery, reveals: route.reveals,
          coach: route.coach - Number(type === 'coach') }]
      })
      const street = options('normal')
      const remaining = route.remaining - 1
      const groups = [{ replies: street, weight: street.length ? 1 : 0 }]
      // Spending a special to outrun a nearby investigator is more plausible
      // than spending it while the team is still making its approach. Screen
      // layouts with Street and emergency escapes only.
      if (!street.length || (voluntarySpecials && street.some(reply =>
        starts.some(start => (distanceToCircle.get(start)?.get(reply.position) ?? Infinity) <= 2)))) {
        const bestStreet = Math.max(...street.map(reply => policy.utility(reply.position, goal, remaining)))
        for (const type of ['alley', 'boat', 'coach'] as const) {
          if (!route[type] || (type === 'coach' && route.remaining < 2)) continue
          const ranked = options(type).map(reply => ({ reply, utility: policy.utility(reply.position, goal, remaining) }))
            .sort((a, b) => b.utility - a.utility || a.reply.position - b.reply.position)
          if (ranked.length) groups.push({ replies: ranked.slice(0, street.length ? 2 : 4).map(item => item.reply),
            weight: (type === 'coach' ? 0.035 : 0.06) * Math.exp(Math.max(-2, Math.min(1.25, ranked[0]!.utility - bestStreet))) })
        }
      }
      const total = groups.reduce((sum, group) => sum + group.weight, 0)
      const next = groups.flatMap(({ replies, weight }) => {
        const probabilities = policy.probabilities(replies.map(reply => reply.path), goal, remaining)
        return replies.map((reply, index) => ({ ...reply, mass: weight / total * probabilities[index]! }))
      })
      transitionCache.set(key, next)
      return next
    }
    const ongoingChance = (route: Reply) => route.viableWithoutDiscovery ? 1 - route.discoveryChance : 0
    const endsGame = (route: Route) => belief.goals.length === route.reveals.length + 1
    const afterReveal = (route: Route): Route => ({ ...route, remaining: 15, reveals: [...route.reveals, route.position] })
    const continuationRisk = (route: Route, goal: number) => {
      const continuations = advance(route, goal, false)
      let risk = continuationCache.get(continuations)
      if (risk === undefined) {
        risk = continuations.reduce((sum, reply) => sum + reply.mass *
          ((ongoingChance(reply) + reply.discoveryChance) * (weights.locationWeights.get(reply.position) ?? 0) *
            responseCost(reply.position, 2) + reply.discoveryChance * (endsGame(reply) ? 1 : 0.25)), 0)
        continuationCache.set(continuations, risk)
      }
      return risk
    }
    const forecast = (position: number, goal: number): Forecast => {
      const key = `${position}/${goal}`
      const cached = forecastCache.get(key)
      if (cached) return cached
      const next = new Map<number, number>()
      const source: Route = { position, ...weights.specialRemaining, remaining: weights.remainingMoves, reveals: [] }
      const prior = weights.pendingDiscoveryAllowed ? discoveryPrior.get(position) ?? 0 : 0
      // Seeing an investigator turn after slot 15 means the engine did not
      // immediately time out. At earlier slots, a white site may be a decoy.
      const pending = prior > 0 && source.remaining === 0 ? 1 : prior
      let interception = pending * (endsGame(source) ? 1 : 0.25)
      const predict = (current: Route, mass: number) => {
        if (!mass || current.remaining <= 0) return
        for (const route of advance(current, goal, includeSecondPly)) {
          const ongoing = ongoingChance(route), discovered = route.discoveryChance
          const probability = mass * route.mass
          next.set(route.position, (next.get(route.position) ?? 0) + probability * (ongoing + discovered))
          interception += probability * (0.6 * (ongoing + discovered) *
            (weights.locationWeights.get(route.position) ?? 0) * responseCost(route.position, 1) +
            discovered * (endsGame(route) ? 1 : 0.25))
          if (includeSecondPly && ongoing) interception += probability * 0.4 * ongoing * continuationRisk(route, goal)
          if (includeSecondPly && discovered && !endsGame(route)) {
            interception += probability * 0.4 * discovered * continuationRisk(afterReveal(route), goal)
          }
        }
      }
      predict(source, 1 - pending)
      if (pending && !endsGame(source)) predict(afterReveal(source), pending)
      const result = { next, interception }
      forecastCache.set(key, result)
      return result
    }
    const score = (histories: BeliefHistory[]) => {
      const sources = new Map<number, number>()
      const goalCount = belief.goals.length || 1
      for (const history of histories) {
        const key = history.position * goalCount + history.goal
        sources.set(key, (sources.get(key) ?? 0) + history.probability)
      }
      const next = new Map<number, number>()
      let risk = 0, surviving = 0
      for (const [key, sourceMass] of sources) {
        const predicted = forecast(Math.floor(key / goalCount), key % goalCount)
        risk += sourceMass * predicted.interception
        for (const [id, probability] of predicted.next) {
          const mass = sourceMass * probability
          next.set(id, (next.get(id) ?? 0) + mass)
          surviving += mass
        }
      }
      let uncertainty = 0
      for (const [id, mass] of next) if (mass > 0) {
        uncertainty -= (weights.locationWeights.get(id) ?? 0) * mass * Math.log2(mass / surviving) / Math.log2(189)
      }
      // Information and interception share the primary objective. Weighted
      // entropy rewards informative answers; averaging posterior threat alone
      // would give information zero value by the law of total expectation.
      return uncertainty + 1.25 * risk + 0.1 * surviving
    }
    const split = (histories: BeliefHistory[], id: number, arrest = false) => {
      const yes: BeliefHistory[] = [], no: BeliefHistory[] = []
      const bit = locationBit(id)
      for (const history of histories) {
        const found = arrest ? history.position === id : (history.visited & bit) !== 0n
        ;(found ? yes : no).push(history)
      }
      return { yes, no }
    }
    const targets = (ids: number[], scenario: Scenario, searching = false): InvestigatorTargets => ({
      searches: ids.filter(id => {
        const outcome = outcomes.get(id)
        return !scenario.resolved.has(id) && outcome && intersection(scenario.possible, outcome.ifYes).size > 0 &&
          intersection(scenario.possible, outcome.ifNo).size > 0
      }),
      arrests: searching ? [] : ids.filter(id => scenario.possible.has(id)),
    })
    const loss = (histories: BeliefHistory[]) => {
      const locations = beliefLocations(histories)
      let mass = 0, uncertainty = 0
      for (const probability of locations.values()) {
        mass += probability
        if (probability > 0) uncertainty -= probability * Math.log2(probability)
      }
      // Keep current evidence valuable even if it has little effect on the
      // next-move forecast. Capturing Jack also saves the remaining chase.
      const entropy = mass > 0 ? uncertainty + mass * Math.log2(mass) : 0
      return score(histories) + 0.18 * mass + 0.05 * entropy
    }
    const chooseSearch = (ids: number[], scenario: Scenario) => {
      const ranked = ids.map(id => {
        const { yes, no } = split(scenario.histories, id)
        const count = intersection(scenario.possible, outcomes.get(id)!.ifYes).size
        return { id, value: loss(yes) + loss(no), count }
      })
      return ranked.sort((a, b) => a.value - b.value || a.count - b.count || a.id - b.id)[0]
    }
    const initial: Scenario = { histories: belief.histories, possible: this.possible,
      resolved: new Set([...this.state.clueLocations, ...this.state.reachedDiscoveries.slice(-1), ...this.state.checkedThisAction]) }
    const miss = (scenario: Scenario, id: number): Scenario => ({ ...scenario,
      histories: split(scenario.histories, id, true).no,
      possible: new Set([...scenario.possible].filter(other => other !== id)) })
    const searchBranches = (scenario: Scenario, id: number): [Scenario, Scenario] => {
      const { yes, no } = split(scenario.histories, id)
      const { ifYes, ifNo } = outcomes.get(id)!
      const resolved = new Set([...scenario.resolved, id])
      return [{ histories: yes, possible: intersection(scenario.possible, ifYes), resolved },
        { histories: no, possible: intersection(scenario.possible, ifNo), resolved }]
    }
    return {
      forecast,
      score,
      chooseAction: (ids: number[]): Action => {
        const later = INVESTIGATOR_ORDER.slice(this.state.activeInvestigator + 1)
        const laterArrests = later.map(color => adjacentCirclesForCrossing(positions[color] ?? ''))
        // Histories keep their original probability mass across branches. A
        // capture contributes zero loss; the same endpoint cannot be caught
        // twice. The survival term values an arrest even when its miss would
        // leave Jack far from a discovery.
        const continuation = (scenario: Scenario, index: number): number => {
          if (!scenario.histories.length) return 0
          if (index === later.length) return loss(scenario.histories)
          if (coveringArrests(scenario.possible, positions, later.slice(index))) return 0
          let best = continuation(scenario, index + 1)
          for (const id of laterArrests[index]!) {
            if (!scenario.possible.has(id)) continue
            best = Math.min(best, continuation(miss(scenario, id), index + 1))
          }
          return best
        }
        const evaluate = (scenario: Scenario) => continuation(scenario, 0)
        const searching = this.state.checkedThisAction.length > 0
        const available = targets(ids, initial, searching)
        let choice: Action = { type: 'pass' }
        let best = evaluate(initial)
        for (const id of available.arrests) {
          const value = evaluate(miss(initial, id))
          if (value < best - 1e-9) { best = value; choice = { type: 'arrest', id } }
        }
        for (const id of available.searches) {
          const [yes, no] = searchBranches(initial, id)
          let afterNegative = evaluate(no)
          // A positive clue ends this investigator's action. A negative
          // permits another search, but cannot unlock a subsequent arrest by
          // this piece. Allow one further check in this bounded forecast.
          for (const next of targets(ids, no, true).searches) {
            const [found, missed] = searchBranches(no, next)
            afterNegative = Math.min(afterNegative, evaluate(found) + evaluate(missed))
          }
          const value = evaluate(yes) + afterNegative
          if (value < best - 1e-9) { best = value; choice = { type: 'search', id } }
        }
        return choice
      },
      expectedScore: (actionable: number[][], colors: InvestigatorColor[] = INVESTIGATOR_ORDER) => {
        let scenarios = [initial]
        for (const [index, ids] of actionable.entries()) {
          const finished: Scenario[] = []
          for (const scenario of scenarios) {
            // Guarantee uses the conservative exact support, never samples.
            if (coveringArrests(scenario.possible, positions, colors.slice(index, actionable.length))) continue
            const available = targets(ids, scenario)
            const firstSearch = chooseSearch(available.searches, scenario)
            let best: Scenario | undefined
            let bestValue = firstSearch?.value ?? loss(scenario.histories)
            for (const id of available.arrests) {
              const missed = miss(scenario, id)
              const value = loss(missed.histories)
              if (value < bestValue - 1e-9) { best = missed; bestValue = value }
            }
            if (best) {
              if (best.histories.length) finished.push(best)
              continue
            }
            let remaining = scenario
            let choice = firstSearch
            while (choice && remaining.histories.length) {
              const [yes, no] = searchBranches(remaining, choice.id)
              if (yes.histories.length) finished.push(yes)
              remaining = no
              choice = chooseSearch(targets(ids, remaining, true).searches, remaining)
            }
            if (remaining.histories.length) finished.push(remaining)
          }
          scenarios = finished
        }
        return scenarios.reduce((sum, scenario) => sum + loss(scenario.histories), 0)
      },
    }
  }
}
