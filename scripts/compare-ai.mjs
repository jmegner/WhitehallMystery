// Paired games against a frozen Git revision, using the real AI turn entry point.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { build, normalizePath } from 'vite'

const colors = ['yellow', 'blue', 'red']
const difficulties = ['Easy', 'Med', 'Hard']
const { values, positionals: seeds } = parseArgs({ allowPositionals: true, options: {
  baseline: { type: 'string', default: 'c3e9332' },
  match: { type: 'string', multiple: true },
  level: { type: 'string', default: 'Easy' },
  deployment: { type: 'string' },
  'from-report': { type: 'string', multiple: true },
  'from-match': { type: 'string' },
  'from-outcome': { type: 'string' },
  'resume-round': { type: 'string' },
  variations: { type: 'string', default: '1' },
  'require-gain': { type: 'string' },
  out: { type: 'string', default: 'node_modules/.cache/ai-review/comparison.json' },
} })
const matches = values.match ?? ['base/base', 'work/base', 'base/work', 'work/work']
const levels = values.level.split(',')
const isMatch = match => /^(base|work)\/(base|work)$/.test(match)
const inputReports = values['from-report'] ?? []
const output = resolve(values.out)
const fromMatch = values['from-match'] ?? 'base/base'
const fromOutcome = values['from-outcome']
const fixedCrossings = values.deployment?.split(',')
const resumeRound = values['resume-round'] === undefined ? undefined : Number(values['resume-round'])
const variations = Number(values.variations)
const requiredRole = values['require-gain']
if (!matches.every(isMatch) || new Set(matches).size !== matches.length || !levels.every(level => difficulties.includes(level)) ||
  !isMatch(fromMatch) || (fromOutcome && !['escape', 'arrest', 'timeout', 'trap'].includes(fromOutcome)) ||
  (requiredRole && !['jack', 'investigators'].includes(requiredRole)) ||
  (fixedCrossings && (fixedCrossings.length !== colors.length || new Set(fixedCrossings).size !== colors.length)) ||
  (resumeRound !== undefined && (![2, 3].includes(resumeRound) || !inputReports.length)) ||
  !Number.isSafeInteger(variations) || variations < 1 || (variations !== 1 && resumeRound === undefined) ||
  (inputReports.length ? seeds.length || fixedCrossings : !seeds.length || values['from-match'] || fromOutcome)) {
  throw new Error('Usage: node scripts/compare-ai.mjs [--baseline REV] [--match work/base] [--out PATH] [--require-gain investigators] ' +
    '([--level Easy,Med] [--deployment YELLOW,BLUE,RED] SEED... | --from-report PATH ' +
    '[--from-match base/base] [--from-outcome escape] [--resume-round 3 [--variations 4]])')
}
if (inputReports.some(path => resolve(path) === output)) throw new Error('Write results to a separate file from the setup reports.')
const recordedSetups = (await Promise.all(inputReports.map(async path => {
  const report = JSON.parse(await readFile(path, 'utf8'))
  return report.games.filter(game => game.match === fromMatch && (!fromOutcome || game.outcome === fromOutcome))
}))).flat()
const continuations = resumeRound === undefined ? recordedSetups : recordedSetups.flatMap(game => {
  const index = game.turns.findIndex(turn => turn.stage === 'jackMove' && turn.round === resumeRound)
  if (index === -1) return []
  const opening = {
    sourceSeed: game.seed,
    round: resumeRound,
    actions: [...(game.opening?.actions ?? []), ...game.turns.slice(0, index).flatMap(turn => turn.actions)],
  }
  return Array.from({ length: variations }, (_, i) => ({ ...game, seed: `${game.seed}-r${resumeRound}-${i + 1}`, opening }))
})
const fixedDeployment = fixedCrossings && Object.fromEntries(colors.map((color, index) => [color, fixedCrossings[index]]))
const setups = inputReports.length ? continuations : seeds.map((seed, index) => ({
  seed, level: levels[index % levels.length], deployment: fixedDeployment,
}))
if (!setups.length) throw new Error('No setups matched the requested reports and outcomes.')
if (new Set(setups.map(setup => setup.seed)).size !== setups.length) throw new Error('Use a distinct seed for each setup.')

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = git('rev-parse', '--verify', `${values.baseline}^{commit}`)
const cache = resolve('node_modules/.cache/ai-review')
await mkdir(cache, { recursive: true })
const cacheRoot = await realpath(cache)
const frozen = await realpath(await mkdtemp(join(cacheRoot, 'frozen-')))
if (dirname(frozen) !== cacheRoot) throw new Error('Unexpected frozen source path')
async function load(root, label) {
  const entry = join(frozen, `${label}.ts`)
  const outDir = join(frozen, label)
  const modules = ['ai', 'aiRandom', 'aiDiscoveries', 'gameEngine', 'history', 'remoteHistory']
  await writeFile(entry, modules.map(module => {
    const file = normalizePath(relative(frozen, join(root, 'src/game', `${module}.ts`)))
    return `export * from ${JSON.stringify(`./${file}`)}`
  }).join('\n'))
  // Snapshot each policy as a bundle. Benchmark turns never include transforms,
  // and editing the worktree during a run cannot change the loaded policy.
  await build({ root, configFile: false, logLevel: 'error', build: { ssr: entry, outDir,
    rollupOptions: { output: { entryFileNames: 'ai.mjs' } } } })
  return import(pathToFileURL(join(outDir, 'ai.mjs')).href)
}

async function sourceFingerprint() {
  const hash = createHash('sha256')
  for (const file of (await readdir('src/game')).sort()) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
    hash.update(file).update(await readFile(join('src/game', file)))
  }
  return hash.digest('hex')
}

function timing(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const percentile = p => sorted[Math.ceil(p * sorted.length) - 1]
  return { count: sorted.length, median: percentile(0.5), p95: percentile(0.95), max: sorted.at(-1) }
}

function outcome(result) {
  if (result.winner === 'jack') return 'escape'
  if (result.reason.includes('arrested')) return 'arrest'
  if (result.reason.includes('fifteen')) return 'timeout'
  if (result.reason.includes('trapped')) return 'trap'
  return result.reason
}

function pairedOutcomes(games) {
  const byMatch = new Map(matches.map(match => [match, new Map(games.filter(game => game.match === match)
    .map(game => [game.seed, game]))]))
  const comparisons = [
    ['investigators', 'base/base', 'base/work'], ['jack', 'base/base', 'work/base'],
    ['investigators', 'work/base', 'work/work'], ['jack', 'base/work', 'work/work'],
  ]
  return comparisons.filter(([, reference, candidate]) => byMatch.has(reference) && byMatch.has(candidate))
    .map(([role, reference, candidate]) => {
      const outcomes = { winToWin: [], lossToWin: [], winToLoss: [], lossToLoss: [] }
      for (const [seed, before] of byMatch.get(reference)) {
        const after = byMatch.get(candidate).get(seed)
        if (!after) continue
        const key = `${before.result.winner === role ? 'win' : 'loss'}To${after.result.winner === role ? 'Win' : 'Loss'}`
        outcomes[key].push(seed)
      }
      return { role, reference, candidate, ...outcomes }
    })
}

try {
  const archive = join(frozen, 'source.tar')
  git('archive', '--format=tar', '-o', archive, revision, 'src')
  execFileSync('tar', ['-xf', archive, '-C', frozen])
  const worktreeGameSource = await sourceFingerprint()
  const policies = { base: await load(frozen, 'base'), work: await load(process.cwd(), 'work') }
  const engine = policies.work
  const apply = (history, action) => engine.gameHistoryReducer(history, { type: 'apply', action })
  const report = { baseline: revision, worktreeHead: git('rev-parse', 'HEAD'), worktreeGameSource, node: process.version,
    platform: process.platform, cpu: cpus()[0]?.model, games: [], summary: {}, paired: [] }
  await mkdir(dirname(output), { recursive: true })
  for (const { seed, level, discoveries: recordedDiscoveries, deployment: recordedDeployment, opening } of setups) {
    const initial = engine.createInitialGame()
    const random = policies.base.aiTurnRandom(seed, initial)
    const discoveries = recordedDiscoveries ??
      (level === 'Easy' ? engine.chooseEasyDiscoveries(random) : engine.chooseDiscoveryCompletion(level, [], random))
    if (!discoveries) throw new Error(`No ${level} discovery set for ${seed}`)
    let setup = engine.createGameHistory(initial)
    for (const circleId of discoveries) setup = apply(setup, { type: 'toggleDiscovery', circleId })
    setup = engine.normalizeRemoteHistory(apply(setup, { type: 'confirmDiscoveries' }))
    // Freeze starting crossings and color order to the reference deployment.
    if (recordedDeployment) {
      for (const color of colors) setup = apply(setup, { type: 'placeInvestigator', crossingId: recordedDeployment[color] })
      setup = engine.normalizeRemoteHistory(setup)
    } else {
      setup = policies.base.playAiTurn(setup, 'jack', policies.base.aiTurnRandom(seed, engine.currentHistoryState(setup)))
    }
    if (engine.currentHistoryState(setup).stage !== 'jackChooseStart') throw new Error(`Illegal setup for ${seed}`)
    const deployment = engine.currentHistoryState(setup).investigatorPositions
    if (opening) {
      for (const action of opening.actions) setup = apply(setup, action)
      const start = engine.currentHistoryState(setup)
      if (start.stage !== 'jackMove' || start.round !== opening.round || start.moveSlot !== 0) {
        throw new Error(`Could not replay the start of round ${opening.round} for ${seed}`)
      }
    }
    const discoveriesAtStart = Math.max(1, engine.currentHistoryState(setup).reachedDiscoveries.length)
    for (const match of matches) {
      const [jack, investigators] = match.split('/')
      let history = setup
      const turns = []
      for (let turn = 0; turn < 120; turn++) {
        const before = engine.currentHistoryState(history)
        if (before.result) break
        const role = engine.playerViewForState(before)
        if (!role) throw new Error(`Unexpected stage: ${before.stage}`)
        const policy = policies[role === 'jack' ? jack : investigators]
        const cursor = history.cursor
        const turnRandom = engine.aiTurnRandom(seed, before)
        const started = performance.now()
        history = policy.playAiTurn(history, role === 'jack' ? 'investigators' : 'jack', turnRandom)
        const ms = performance.now() - started
        if (history.cursor === cursor) throw new Error(`No progress: ${match} ${seed} ${before.stage}`)
        const after = engine.currentHistoryState(history)
        turns.push({ role, stage: before.stage, round: before.round, move: before.moveSlot, ms,
          actions: history.entries.slice(cursor + 1, history.cursor + 1).map(entry => entry.action),
          jackAfter: after.currentJack, positions: after.investigatorPositions, log: after.publicLog.slice(before.publicLog.length) })
      }
      const final = engine.currentHistoryState(history)
      if (!final.result) throw new Error(`Game did not finish: ${match} ${seed}`)
      const game = { seed, match, level, discoveries, deployment, opening, result: final.result, outcome: outcome(final.result),
        reached: final.reachedDiscoveries, newDiscoveries: final.reachedDiscoveries.length - discoveriesAtStart,
        jackMoves: turns.filter(turn => turn.role === 'jack').length, turns }
      report.games.push(game)
      const games = report.games.filter(game => game.match === match)
      report.summary[match] = {
        games: games.length,
        outcomes: Object.fromEntries(['escape', 'arrest', 'timeout', 'trap'].map(reason =>
          [reason, games.filter(game => game.outcome === reason).length])),
        discoveries: games.reduce((sum, game) => sum + game.newDiscoveries, 0),
        jackMoves: games.reduce((sum, game) => sum + game.jackMoves, 0),
        jackMs: timing(games.flatMap(game => game.turns.filter(turn => turn.stage === 'jackMove').map(turn => turn.ms))),
        startAndFirstMoveMs: timing(games.flatMap(game => game.turns.filter(turn => turn.stage === 'jackChooseStart').map(turn => turn.ms))),
        investigatorMs: timing(games.flatMap(game => game.turns.filter(turn => turn.role === 'investigators').map(turn => turn.ms))),
      }
      report.paired = pairedOutcomes(report.games)
      await writeFile(output, JSON.stringify(report, null, 2))
      console.log(JSON.stringify({ seed, match, level, outcome: game.outcome, reached: game.reached, jackMoves: game.jackMoves }))
    }
  }
  console.log(JSON.stringify({ summary: report.summary, paired: report.paired }, null, 2))
  if (requiredRole) {
    const pairs = report.paired.filter(pair => pair.role === requiredRole)
    const sawBaselineWin = pairs.some(pair => pair.winToWin.length || pair.winToLoss.length)
    const sawBaselineLoss = pairs.some(pair => pair.lossToWin.length || pair.lossToLoss.length)
    const converted = pairs.some(pair => pair.lossToWin.length)
    const regressed = pairs.some(pair => pair.winToLoss.length)
    if (!sawBaselineWin || !sawBaselineLoss || !converted || regressed) {
      console.error(`Gain check failed for ${requiredRole}. It requires baseline wins and losses, at least one loss converted and zero wins lost.`)
      process.exitCode = 1
    }
  }
} finally {
  await rm(frozen, { recursive: true, force: true })
}
