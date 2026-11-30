# Whitehall Mystery AI experiments

The benchmark compares each changed policy against a frozen opponent on the same
discovery set and deployment. The older [pursuit review](ai-pursuit-review.md) and
[Jack pacing review](ai-jack-pacing-review.md) describe the previous iterations.

## Changes retained

| Area | Result |
| --- | --- |
| Investigator actions | [The planner](../src/game/aiInvestigatorPlanning.ts) compares arrests, searches and passing on one objective. It credits a hit once, conditions on misses, and lets another clue search follow a negative answer. The real action forecast reserves up to two later arrest attempts and the next real decision uses the updated evidence. Movement uses a cheaper greedy action forecast. |
| Jack risk | [Jack's planner](../src/game/aiJack.ts) projects public evidence separately for each announced move type and estimates how much belief each investigator could concentrate on Jack's destination. Geometry still accounts for at least half of each threatened destination's arrest cost. Physical traps and deadline checks still apply. The model estimates exposure before investigators search and uses the same estimate for different secret Coach paths to the same endpoint. |
| Voluntary specials | The full investigator forecast considers voluntary specials on its first ply when a viable Street reply is within an investigator's next-turn response range. Both plies retain emergency specials. The forecast caps voluntary destinations at two per type, weights the types separately, and counts each Coach endpoint once. Historical clue inference keeps all distinct Coach paths. |
| Discovery arrivals | The rollout branches on reveal versus no reveal using per-location probabilities conditioned on the public round start, discoveries revealed so far and earlier clues. Only the reveal branch resets the clock. A projected reveal conditions the full discovery-set prior before calculating the odds of the remaining locations. An investigator turn after slot 15 implies a pending discovery. A final discovery ends the simulated chase after the opportunity for an arrest. |
| Team movement | [The movement planner](../src/game/aiInvestigators.ts) reserves space in the six-crossing shortlist for complementary blocks and coverage. It screens at most 216 legal layouts at one ply and evaluates at most 48 at two plies. It still searches all legal combinations for guaranteed arrest coverage before pruning. |

The forecast mixes the Easy distribution over complete sets with independent
uniform choices in each unrevealed quadrant. Conditioning on a projected reveal
changes the mixture weights, and a reveal outside the Easy distribution leaves
the uniform component available. Both the forecast and its terminal condition
track every reveal in the current branch.

Coupling complete sets to trail samples was deferred. The forecast still
approximates the connection between Jack's route and secret goals, and the
engine checks special paths against the actual secret set when Jack moves.
The optimistic Street and emergency-special frontier serves as a pursuit
tie-break and fallback. No coefficients were fit on the held-out games.

## What the early trials ruled out

- The first action evaluator put too much value on speculative arrests. It
  caught Jack before the first reveal in `review-1`, `review-3` and `review-4`,
  but let him escape in `review-2`, which the baseline investigators won. At
  R1 M2 in that game Red guessed 37 instead of finding Jack's earlier visit
  there. The final version gives more value to information about the current
  endpoint and uses the revised objective in movement planning too.
- Adding voluntary specials to both forecast plies won all four `review-*`
  games, as did the baseline. Jack completed six discoveries after the start
  across the four games, against five in the baseline. The exploratory run's
  investigator p95 exceeded 12 seconds under concurrent load. That version was
  dropped in favor of a narrower lookahead and one-ply layout screening.
- A uniform public-support risk model for Jack produced five new discoveries
  and zero escapes across the four `review-*` seeds. Weighting plausible arrests
  with the existing route model reached six and still produced zero escapes.
  Against frozen investigators in the four `pilot-*` games, the weighted Jack
  escaped once (`pilot-03`), compared with zero escapes for baseline Jack.

## Reproduce the comparisons

The baseline was `c3e9332c0bb0a85496be6131be00e4afce60b6ac`. The first
candidate was the worktree at that revision with game-source SHA-256
`55cfb904d9519c26bb9c47a135a3cfd989824da6243a0955ee5fad681cfb0ee3`.
The comparison script bundles each policy once, then emits JSON with the setup,
replayable actions, outcome and timings for every game. `work/base` means
candidate Jack against baseline investigators. `base/work` swaps the policies.
The listed discovery difficulty cycles through the seeds in order, and every
matchup on a seed starts with the baseline's deployment for that seed.

```powershell
node scripts/compare-ai.mjs --level Easy,Med,Hard --match base/base --match work/base --match base/work --out node_modules/.cache/ai-review/heldout.json hold-01 hold-02 hold-03 hold-04 hold-05 hold-06 hold-07 hold-08
node scripts/compare-ai.mjs --level Easy,Med,Hard --match work/work --out node_modules/.cache/ai-review/self-play.json hold-01 hold-02 hold-03 hold-04
node scripts/compare-ai.mjs --baseline a46a9b3 --match base/base --match work/base --match base/work --out node_modules/.cache/ai-review/historic.json historic-01 historic-02 historic-03 historic-04
```

Times are elapsed milliseconds on Windows, Node 24.11.1 and an Intel Core
i7-10700F. Investigator times cover movement and actions together. Jack's first
move includes start selection and is measured separately. Discovery selection,
deployment, bundle creation and trace export are excluded. Different policies
visit different positions, and some runs overlapped other local tests. These
measurements describe actual turns in these runs rather than a same-position
microbenchmark.

## Held-out results

The investigators won every held-out matchup. Against the same frozen Jack,
the candidate investigators reduced discoveries in three paired games, let
Jack reach one more in two, and tied in three. They ended five games sooner,
two later, and one in the same number of moves. Candidate Jack completed one
more discovery in total against the baseline investigators. These eight paired
games establish no win-rate gain for either side.

| Jack / investigators | Games | Escapes / arrests / timeouts / traps | Discoveries after start | Jack moves | Jack median / p95 / max ms | Investigator median / p95 / max ms |
| --- | ---: | --- | ---: | ---: | --- | --- |
| Baseline / baseline | 8 | 0 / 6 / 1 / 1 | 9 | 131 | 4 / 9 / 20 | 896 / 2,191 / 2,637 |
| Candidate / baseline | 8 | 0 / 8 / 0 / 0 | 10 | 128 | 11 / 30 / 44 | 583 / 1,922 / 2,711 |
| Baseline / candidate | 8 | 0 / 8 / 0 / 0 | 7 | 84 | 5 / 10 / 15 | 876 / 3,418 / 3,597 |
| Candidate / candidate | 4 | 0 / 4 / 0 / 0 | 3 | 38 | 14 / 37 / 38 | 861 / 2,567 / 2,906 |

With baseline investigators held fixed, Jack's start plus first move had a
median of 37 → 49 ms and a worst case of 58 → 219 ms. The slowest regular Jack
turn was `hold-07`, round 1, slot 9. The candidate investigators had a similar
median turn duration and a 1.23-second higher p95. The slowest was `hold-07`,
round 1, slot 8. On that seed they arrested Jack after 12 moves and no new
discoveries. The baseline needed 25 Jack moves, allowed one discovery and won
by timeout.

Each cell below gives the result, discoveries after start and Jack moves. A Coach
is one move in this count and costs two move-track slots in the engine.

| Seed | Difficulty | Discovery set | Base / base | Work / base | Base / work | Work / work |
| --- | --- | --- | --- | --- | --- | --- |
| hold-01 | Easy | 60, 71, 134, 148 | Arrest, 1, 13 | Arrest, 1, 15 | Arrest, 1, 14 | Arrest, 1, 14 |
| hold-02 | Medium | 32, 78, 147, 173 | Arrest, 0, 10 | Arrest, 0, 9 | Arrest, 0, 8 | Arrest, 0, 7 |
| hold-03 | Hard | 17, 79, 152, 172 | Arrest, 2, 14 | Arrest, 2, 14 | Arrest, 2, 11 | Arrest, 2, 11 |
| hold-04 | Easy | 42, 55, 161, 169 | Arrest, 2, 23 | Arrest, 2, 22 | Arrest, 0, 6 | Arrest, 0, 6 |
| hold-05 | Medium | 14, 64, 123, 146 | Arrest, 0, 9 | Arrest, 0, 9 | Arrest, 1, 9 | — |
| hold-06 | Hard | 2, 62, 122, 151 | Trap, 2, 27 | Arrest, 2, 27 | Arrest, 1, 12 | — |
| hold-07 | Easy | 53, 60, 145, 161 | Timeout, 1, 25 | Arrest, 2, 20 | Arrest, 0, 12 | — |
| hold-08 | Medium | 35, 47, 170, 177 | Arrest, 1, 10 | Arrest, 1, 12 | Arrest, 2, 12 | — |

`hold-04` is a good example of better containment. `hold-08` is a counterexample.
Reproduce either by running its two matchups and specifying its difficulty with
`--level Easy` or `--level Med`, respectively. The JSON records the public
actions and what Jack did, so it can also be used to reconstruct a single turn.

The historical comparison used `a46a9b39ff98233d463007d84c08b59c2413cf87`,
before Jack's deadline-planning update. Across four Easy seeds all 12 games
ended in arrests. The historical pairing allowed two new discoveries in 63
Jack moves. Candidate investigators allowed two in 42 moves against historical
Jack. Candidate Jack reached three in 50 moves against historical investigators.

## Conditioning on projected discoveries

The follow-up candidate has game-source SHA-256
`bb5f781d51b1486ac6d6f9af123351d5336682cdd13a01388fe108e131710340`.
The regression test covers cross-quadrant probability updates, two reveals in
the same forecast and recovery when a reveal was impossible under Easy.

```powershell
node scripts/compare-ai.mjs --level Easy,Med,Hard --match base/work --out node_modules/.cache/ai-review/conditioned-heldout.json hold-01 hold-02 hold-03 hold-04 hold-05 hold-06 hold-07 hold-08
node scripts/compare-ai.mjs --level Easy,Med,Hard --match work/base --out node_modules/.cache/ai-review/conditioned-jack.json hold-01 hold-02 hold-03 hold-04 hold-05 hold-06 hold-07 hold-08
node scripts/compare-ai.mjs --level Easy,Med,Hard --match work/work --out node_modules/.cache/ai-review/conditioned-self-play.json hold-01 hold-02 hold-03 hold-04
```

All 20 action traces matched the first candidate, with every game ending in
arrest. The new test verifies the change in discovery probabilities. These
games showed no change in play on the tested setups.

| Jack / investigators | Games | Discoveries after start | Jack moves | Jack median / p95 / max ms | Investigator median / p95 / max ms |
| --- | ---: | ---: | ---: | --- | --- |
| Baseline / follow-up | 8 | 7 | 84 | 5 / 11 / 17 | 1,001 / 3,471 / 4,654 |
| Follow-up / baseline | 8 | 10 | 128 | 10 / 34 / 75 | 569 / 2,105 / 2,554 |
| Follow-up / follow-up | 4 | 3 | 38 | 12 / 31 / 32 | 738 / 2,363 / 2,615 |

The slowest investigator turn was `hold-08`, round 1, slot 6, against frozen
Jack. The first run for this matchup measured 876, 3,418 and 3,597 ms
for the median, p95 and maximum. Both runs include concurrent local work, so
the difference does not isolate the computation cost of conditioning on reveals.

## Measuring changes in wins and losses

The expanded tournament keeps Jack's policy fixed when comparing investigator
outcomes and keeps the investigator policy fixed when comparing Jack outcomes.
The JSON `paired` entries list the seeds in all four outcome categories.
`--require-gain investigators` or `--require-gain jack` makes the command
exit unsuccessfully unless the paired sample includes both baseline wins and
baseline losses, the candidate converts a loss, and it retains every baseline win.

The standard-deployment sample used 48 new Easy seeds, `easy-sweep-01` through
`easy-sweep-48`, and 18 new seeds, `mixed-sweep-01` through `mixed-sweep-18`,
cycling through Easy, Medium and Hard. A separate screen used three fixed legal
deployments in yellow, blue, red order. The southern deployment offered more
baseline escapes in the screen, so a fresh set of seeds tested that deployment
with both investigator policies. Results from that deployment describe the
challenge setup.

| Setup | Deployment | Seeds |
| --- | --- | --- |
| Default Easy | Baseline AI | `easy-sweep-01` through `easy-sweep-48` |
| Default mixed difficulty | Baseline AI | `mixed-sweep-01` through `mixed-sweep-18` |
| Legal deployment screen, Easy | JC, JH, HP | `spread-1-01` through `spread-1-08` |
| Legal deployment screen, Easy | JD, HZ, FP | `spread-2-01` through `spread-2-08` |
| Legal deployment screen, Easy | FP, HZ, HP | `spread-3-01` through `spread-3-08` |
| New southern deployment pairings, Easy | FP, HZ, HP | `south-sweep-01` through `south-sweep-16` |
| Revised Jack, default AI deployment | Baseline AI | `pressure-01` through `pressure-12`, cycling Easy, Medium and Hard |

```powershell
$easy = 1..48 | ForEach-Object { 'easy-sweep-{0:D2}' -f $_ }
node scripts/compare-ai.mjs --level Easy --match base/base --match base/work --require-gain investigators --out node_modules/.cache/ai-review/easy-paired.json @easy
$mixed = 1..18 | ForEach-Object { 'mixed-sweep-{0:D2}' -f $_ }
node scripts/compare-ai.mjs --level Easy,Med,Hard --match base/base --match base/work --match work/base --out node_modules/.cache/ai-review/mixed-paired.json @mixed
$south = 1..16 | ForEach-Object { 'south-sweep-{0:D2}' -f $_ }
node scripts/compare-ai.mjs --level Easy --deployment FP,HZ,HP --match base/base --match base/work --out node_modules/.cache/ai-review/south-paired.json @south
```

To replay a selected loss, `--from-report PATH --from-match base/base
--from-outcome escape` restores the seed, difficulty, discoveries and deployment
from the original result. Adding `--resume-round 3 --variations 5` replays the
opening actions and branches from the third round with five decision seeds.
Branches from the same position belong to one challenge setup.

### Paired outcomes

| Investigator sample | Pairs | Win to win | Loss to win | Win to loss | Loss to loss |
| --- | ---: | ---: | ---: | ---: | ---: |
| Default Easy | 48 | 45 | 0 | 2 | 1 |
| Default mixed difficulty | 18 | 18 | 0 | 0 | 0 |
| New southern deployment pairings | 16 | 14 | 0 | 2 | 0 |
| Selected alternate-deployment escapes | 2 | 0 | 2 | 0 | 0 |
| Revised Jack, new seeds | 12 | 12 | 0 | 0 | 0 |
| Revised Jack, earlier pilot escape | 1 | 0 | 0 | 0 | 1 |
| Total | 97 | 89 | 2 | 4 | 2 |

The revised investigators won 91 of 97 pairs and the baseline won 93. The
candidate fails the no-regression requirement. The two conversions came from
the screen of alternate deployments. The fresh sample at the same southern
deployment had zero baseline losses and two candidate losses. The pooled count
includes selected challenge cases and multiple Jack policies, so it describes
this benchmark rather than a general win rate. The Jack-side comparison on the
18 default mixed seeds stayed at zero wins for both Jack policies.

The default Easy screen found one baseline investigator loss in 48 games.
Two of 24 alternate deployments also produced baseline losses, both with
the southern deployment. The revised investigators arrested Jack in both of
those games. They lost the default-deployment escape from the opening and in
all five round-three variations. Against revised Jack, both investigator
policies lost `pilot-03`, a setup identified in the earlier pilot.

| Setup | Discovery locations | Baseline investigators | Revised investigators |
| --- | --- | --- | --- |
| `spread-3-04` | 42, 51, 129, 139 | Escape | Arrest |
| `spread-3-07` | 45, 72, 122, 185 | Escape | Arrest |
| `easy-sweep-48` | 35, 43, 177, 187 | Escape | Escape |
| `easy-sweep-05` | 44, 72, 129, 161 | Arrest | Escape |
| `easy-sweep-17` | 24, 32, 134, 169 | Arrest | Escape |
| `south-sweep-02` | 18, 44, 147, 155 | Arrest | Escape |
| `south-sweep-08` | 31, 78, 130, 155 | Trap | Escape |

The two conversions above can be replayed together. Jack uses the frozen
baseline policy in both comparisons.

```powershell
node scripts/compare-ai.mjs --level Easy --deployment FP,HZ,HP --match base/base --match base/work --out node_modules/.cache/ai-review/escape-replays.json spread-3-04 spread-3-07
```

## Verification

Lint, the production build and all 392 project unit tests passed. The earlier
count of 777 also included tests from a local copy of the baseline. The 37 targeted
Chromium checks passed against the production bundle, covering the real AI
worker, saved turns, refresh, undo/redo and replay. Playwright supplied the
built files directly because local socket connections were denied. The full
networked browser suite and Android Chrome and Firefox remain unverified.
