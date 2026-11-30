# Whitehall Mystery: Non-Neural AI Implementation Plan

## Task for Codex

Improve the strength and efficiency of both Whitehall Mystery AIs using conventional algorithms: better opponent models, probability estimates, heuristic evaluation, coordinated planning, and bounded lookahead. Implement the priorities below incrementally and validate each change against a frozen baseline.

Use the existing rules engine, exact public-evidence deduction, and AI architecture as the foundation. This is an implementation brief, not a request for a neural-network project. Do not introduce neural networks, embeddings, imitation learning, policy-gradient training, model-serving infrastructure, or GPU requirements. Offline optimization of ordinary heuristic coefficients is an optional later task.

The intended deliverable is working, tested code plus a concise report explaining behavior changes, measured results, runtime costs, and remaining limitations. Use reasonable implementation judgment; the proposals below are hypotheses to test, not guarantees of stronger play. Do not retain a change merely because this document suggested it.

## Repository and baseline

- Repository: <https://github.com/jmegner/WhitehallMystery>
- Reviewed commit: [`c3e9332c0bb0a85496be6131be00e4afce60b6ac`](https://github.com/jmegner/WhitehallMystery/commit/c3e9332c0bb0a85496be6131be00e4afce60b6ac).
- The default branch still pointed to this commit when checked on November 21, 2026.
- Reinspect the checkout before implementation. If it has advanced, adapt this plan to the current implementation rather than reverting newer work.
- Read and follow the repository's `AGENTS.md` and any applicable nested instructions. The project treats the three investigators as one cooperating player.
- Prefer changes within the existing TypeScript AI and headless simulation code. A user-interface redesign or a wholesale engine rewrite is outside scope.

### Existing capabilities to preserve

The source is more advanced than portions of the README. Do not implement these features again as if absent:

| Area | Already implemented | Main entry points |
| --- | --- | --- |
| Jack evaluation | Safety, mobility, goal progress, revisits, special-token costs, and deadline feasibility | `src/game/aiJack.ts`, `aiJackScoring.ts`, `aiDiscoveryDistance.ts` |
| Jack defensive forecast | A bounded coordinated investigator repositioning forecast, including legal and safe escapes | `src/game/aiJackLookahead.ts` |
| Public deduction | Constraints from movement, searches, arrest misses, blockers, and observation timing | `src/game/inference.ts` |
| Probabilistic investigator belief | Forward endpoint/goal-quadrant inference under a hand-written movement policy; backward samples of visited trails | `src/game/aiInvestigatorBelief.ts` |
| Investigator planning | Joint movement scoring, weighted uncertainty, two-turn interception, search branches, and coordinated arrest coverage | `src/game/aiInvestigators.ts`, `aiInvestigatorPlanning.ts`, `investigatorTactics.ts` |
| Repeatable simulation | Seeded headless games using the actual rules and AI, with outcomes and turn timings | `scripts/analyze-ai-playthroughs.mjs` |

The belief probabilities describe the hand-written model; they are not calibrated probabilities of human play. Sampled histories approximate some correlations. Keep that distinction explicit in code, diagnostics, and documentation.

## Required invariants

1. **Investigators act only on public information.** Preserve the `InvestigatorKnowledge` boundary. Apply it inside hypothetical rollouts as well as to real decisions. The simulator can know hidden truth to generate observations, but an investigator policy must not receive that truth.
2. **Keep deduction separate from prediction.** A low model probability, a missing particle, or an exhausted sample budget cannot establish impossibility. Preserve sound public-evidence support and the distinction between display/deduction support and deadline-viable planning hypotheses.
3. **Clue searches concern the trail; arrests concern the current location.** Preserve observation timing. A negative search does not prohibit a later visit. Include Coach intermediate locations where the engine makes them part of the trail.
4. **Preserve real turn sequencing.** Searches stop after a positive clue; subsequent choices can depend on earlier answers. Respect action-mode restrictions, investigator order, occupancy, discovery reveals, and the engine's actual win/loss timing.
5. **Respect resource and deadline rules.** Coach consumes two move-track slots. Specials consume finite tokens. Apply the actual rules for discovery arrivals, final Street arrival, pending reveals, and round resets. Never reset the deadline merely because a location could be a discovery in some other hidden-state hypothesis.
6. **Keep decisions reproducible and bounded.** Use stable iteration order, seeded randomness, and deterministic work budgets for search and sampling. Preserve refresh, undo/redo, worker cancellation, and replay behavior. Avoid choosing a different move merely because a wall-clock cutoff occurred at a different moment.
7. **Preserve tactical guarantees based on sound support.** When exact coverage proves investigators can catch every viable possibility, retain that tactic. A sampled posterior containing one location is not a proof that only one location is possible. Conversely, geometric arrest reach alone is not proof that investigators know where to arrest.

## Priority 0: Establish measurement and an implementation baseline

Extend the existing playthrough tooling before changing strategy. Preserve a runnable baseline through a separate worktree, recorded revision, or explicit baseline policy selection; do not leave a second full copy of the production AI in the application indefinitely.

### Required measurements

- Fixed discovery sets, start/deployment conditions where appropriate, and deterministic seeds for paired comparisons.
- Win/loss counts for each side; reason for losses, especially arrest, timeout, and trapping; discoveries completed; and game length.
- Per-side decision-time distributions, including median and a high percentile. Record machine/runtime details and whether setup is included.
- Work counts useful for explaining cost: candidate layouts, belief states/histories, forecast expansions, and cache hits where practical.
- A small set of representative replayable failures and tactical fixtures.

Evaluate new Jack against frozen investigators and new investigators against frozen Jack. Also test the combined system, but do not expect both sides' win rates to rise when they only play each other. Include varied opponent styles or historical versions to detect overfitting.

Keep tuning setups separate from held-out evaluation setups. Begin with fast smoke comparisons and expand the tournament for promising changes. Report sample sizes and uncertainty; four seeds or a handful of wins does not establish general strength. If the available compute only supports a small sample, state that limitation.

The existing pursuit report records historical local Node investigator hunt times of median 1.21 seconds and maximum 2.92 seconds, excluding deployment. Hardware is unspecified. Treat these as motivation to profile, not a current performance target or a benchmark of the implementation machine.

**Acceptance:** a repeatable command compares baseline and candidate, emits machine-readable results, and can reproduce a reported failure from its setup and seed.

## Priority 1: Forecast voluntary special moves

### Current limitation

`InvestigatorPlanning.forPositions()` contains an `advance()` forecast that normally expands Street replies. Alley, Boat, and Coach replies are added only when every Street continuation loses. This captures emergency rescues but misses proactive specials that evade a cordon, change direction, or gain positional advantage.

### Implementation

- Consider legal, deadline-viable replies of every available movement type in ordinary forecasts.
- Use a transparent hand-written probability model incorporating progress, interception risk, mobility, remaining time, and token conservation. Reuse existing scoring concepts where sensible.
- Give move types and destinations controlled probability mass. Do not let a move type dominate simply because its representation enumerates many routes. A hierarchical distribution over type, destination, and path is one reasonable implementation.
- Keep distinct Coach intermediate paths when they change clue outcomes or legality; avoid multiplying mass through duplicate representations of the same action.
- Retain nonzero support for unusual legal choices in the predictive model. Bound work using a small, diverse shortlist after legality checks, while keeping exact deduction separate.
- Audit related fallback forecasts such as `futureStreetLocations()`. Clarify whether each function is an intentional Street-only heuristic, a probabilistic forecast, or a sound reachability bound; do not mix those meanings.

### Acceptance cases

- A position with viable Street moves still assigns some forecast probability to a useful legal special.
- Exhausted tokens and insufficient move-track slots prevent the corresponding action.
- Coach path multiplicity alone cannot overwhelm Street probability.
- An emergency special remains available when all Street replies lose.
- Forecast normalization and ordering are deterministic, and profiling shows a bounded increase in work.

## Priority 2: Compare arrests, searches, and passes on a common objective

### Current limitation

`chooseArrest()` generally declines speculative arrests when useful searches exist. `chooseSearch()` gives priority to searches whose positive branch leaves a singleton endpoint before comparing the ordinary expected score. These rules can force information gathering even when an arrest or a different search is more valuable.

### Implementation

- Preserve proven coordinated capture opportunities first.
- For other legal actions, compare arrest, search, and pass using the same bounded expected-utility evaluator. Use capture, survival, interception, useful information, remaining investigator actions, and deadline pressure as explicit components.
- Represent capture as an absorbing winning result. For an arrest, weight the hit and miss branches by belief mass. For a search, weight positive and negative branches and account for the resulting continuation options.
- After a negative search, the same investigator may have further legal searches; after a positive result, its search action ends. Later investigators can use the new observation.
- Condition later arrest probabilities on earlier misses. Overlapping coverage must not count the same capture probability more than once.
- Treat a singleton-positive search as useful because of its probability and tactical consequences, rather than giving every such search unconditional precedence.
- Evaluate pass with its actual consequences. It can preserve a later investigator's useful action, but it does not grant an extra movement or action.
- An explicit hand-written utility and shallow search are sufficient. Do not describe a heuristic score as a calibrated probability of winning.

### Acceptance cases

- A tactical fixture makes a speculative arrest preferable to low-value information gathering despite a useful search being available.
- A contrasting fixture makes a useful search preferable to a weak speculative arrest.
- An extremely unlikely singleton-positive clue does not automatically outrank a more valuable alternative.
- A positive clue changes the remaining action sequence correctly; changing search order can change its value.
- Proven capture plans and legal action-mode restrictions remain intact.

Avoid brittle tests of arbitrary numeric coefficients. Construct positions where the intended tactical distinction is clear, and assert legal actions and meaningful strategic behavior.

## Priority 3: Make Jack's risk assessment depend on investigator knowledge

### Current limitation

Jack's score and escape forecast primarily assess physical reach, blocking, and available exits. They do not directly distinguish a plausible arrest location from one that investigators have little reason to choose.

### Implementation

- Derive an investigator-facing view of the public evidence for each candidate Jack move, including the public movement type and any observations that legitimately become available.
- Estimate how the investigators would move, search, and arrest using a bounded public-information opponent model. Reuse or factor existing investigator evaluation where practical.
- Add expected capture/exposure risk to Jack's evaluation, alongside progress, deadline slack, future escape options, and token costs. Also consider how the trail changes likely future clue results.
- Keep physical trap detection and hard deadline/legality checks. Blend model-dependent risk with conservative geometric information instead of allowing a mistaken probability model to erase physical danger.
- If all legal moves are risky or already losing, return a legal fallback. Do not produce an empty plan merely because no candidate meets the preferred safety or deadline threshold.
- Maintain some robustness to unpredictable investigator choices. Do not assume that a location given zero mass by one approximate model is safe from arrest.
- Avoid mutually recursive full planners: Jack must not invoke an investigator planner that invokes Jack's full planner again. Use a cheap bounded opponent model or a clearly limited rollout depth.
- During hypothetical investigator decisions, hide Jack's sampled or actual private state. Hidden truth is used only to resolve the consequences of a chosen action.

### Acceptance cases

- Two Jack decisions with the same physical positions and remaining resources but different public evidence can receive different risk estimates.
- A route exposing Jack to a highly informed investigator is penalized more than the same geometry with diffuse public evidence, all else equal.
- Being physically in arrest range is not treated as certain capture without a valid tactical argument.
- A physically trapped or deadline-infeasible move is not rescued by a favorable probabilistic score.
- Existing emergency escapes, discovery timing, and Coach conservation regressions remain meaningful.

These tests establish that knowledge affects the decision. They should not demand that Jack always take a deceptive or nearby route: progress and survival may legitimately outweigh concealment.

## Priority 4: Preserve complementary investigator movement plans

### Current limitation

`planInvestigatorMoves()` ranks destinations per investigator, retains six per piece, and then scores combinations. A crossing valuable mainly as one part of a coordinated blockade can disappear before joint evaluation.

### Implementation

- Keep exact guaranteed-arrest matching before heuristic pruning.
- Expand candidate selection to retain diverse strategic functions: informative search positions, likely interceptions, bottlenecks, complementary coverage, and staying put when useful.
- Use a bounded beam over partial joint placements, or a small additional quota of complementary candidates. Condition later choices on earlier placements.
- Score the team jointly so redundant coverage does not receive the same value as coverage of separate dangerous routes.
- Respect movement order and occupancy: a crossing vacated earlier can become available, while simultaneous occupation remains illegal.
- Start with modest deterministic budgets and compare strength versus runtime. Increasing every candidate count or search depth without measurement is not the goal.

### Acceptance cases

- A fixture with a valuable coordinated blockade remains discoverable even when one destination is weak under an isolated-piece score.
- Teammates can take complementary roles without fixed color-based assignments.
- Legal sequential occupancy and guaranteed capture behavior remain correct.
- Candidate diversity has an observable bounded cost, recorded in diagnostics.

## Priority 5: Preserve correlations between possible secret discovery sets

This is a larger extension. Implement it after the earlier changes and profiling establish a stable baseline. Keep it isolated so it can be simplified or disabled if its cost exceeds its benefit.

### Current limitation

The Easy discovery-set distribution informs the prior, but pursuit compresses it to goal-quadrant models. Forecasts can then treat an eligible white location as a discovery without representing which complete secret set would make that true.

### Implementation

- Maintain a bounded set of weighted hypotheses about complete remaining discovery sets, optionally with a next-goal preference. A next-goal preference is a behavioral hypothesis, not a rule that Jack cannot change direction.
- Condition hypotheses on revealed discoveries, public movement history, observed clues, and rules that constrain visits or special traversal of unrevealed discoveries.
- Preserve a prior component supporting legal human-selected sets outside the Easy sampler. Sampling preferences must never become deductions about human choices.
- Couple hidden-goal hypotheses with plausible route histories sufficiently to evaluate legality and search outcomes. Do not silently multiply independent goal and route marginals when their correlation matters.
- Keep each sampled discovery set consistent throughout its simulated trajectory; do not redraw it independently at each future move. Public special-token inventories carry across round changes according to the engine.
- Retain chronology or reconstructible paths where needed. A final visited-location bitset alone cannot validate every time-dependent observation or discovery event.
- In a sampled full-state forecast, reset the round only for an actual discovery in that hypothesis and at the engine's proper reveal point. If using marginal probabilities, branch and weight the discovery/no-discovery outcomes explicitly.
- Avoid taking the Cartesian product of every possible set and every path. Use bounded sampling, caching, and reusable constraints.
- Provide a deterministic recovery/fallback when a surprising legal observation eliminates all samples. Do not overwrite sound deduction with an empty particle result.

### Acceptance cases

- Revealing a discovery changes the probabilities of other goals through full-set correlations.
- An arbitrary eligible white location does not automatically reset the forecast deadline.
- A human-selected legal set outside the Easy distribution remains supported by deduction and recoverable by planning.
- Special-move legality is checked against each sampled set; intermediate Coach locations are handled correctly.
- A surprising valid clue does not crash the planner or produce false certainty.

## Optional follow-up: Tune ordinary heuristic coefficients

After the strategy structure is stable, expose a small set of meaningful coefficients in a centralized configuration: progress versus risk, token conservation, information versus interception, uncertainty reserve, and candidate diversity.

Use a reproducible derivative-free search such as random search, coordinate search, or an evolutionary method over headless tournaments. Start simple; a new optimization dependency is not required. This is non-neural parameter fitting, not a replacement game policy.

- Tune against an opponent pool and diverse setups, not only the current counterpart.
- Use separate held-out setups for final comparisons.
- Restrict values to reasonable ranges and preserve rule-level safeguards outside the tunable objective.
- Save the seed, tested configuration, opponent revisions, and measured results.
- Keep tuning tools offline. Ship only the selected constants and conventional algorithms.

Do not make broad coefficient tuning a prerequisite for finishing the core implementation. Large new MCTS/ISMCTS systems are also optional future work; bounded forecasts and improved evaluation are the first implementation target.

## Performance and reliability requirements

- Profile before optimizing or adding substantial lookahead. Reuse immutable map distances and legal-transition data, and avoid repeated belief reconstruction for every candidate layout.
- Build beliefs from actual past evidence. Hypothetical future investigator positions must not rewrite the inferred probabilities of historical moves.
- Cache using all relevant public state, resource budgets, observations, policy settings, and proposed positions. Keep private Jack evaluations separate from investigator-facing caches.
- Use bounded history, candidate, and expansion counts. A final robustness path should always return a legal action when one exists.
- Compare candidates using a shared deterministic sample set when practical. On interrupted computation, use a completed evaluation or the legal fallback, never an incomparable partial score. Preserve rejection of stale worker results after the game state changes.
- If a forecast cannot be computed, use the existing safe fallback or a simpler conventional heuristic rather than treating the missing result as certainty.
- Preserve the Web Worker boundary and responsiveness. Avoid adding user preferences or difficulty controls unless needed for the task; any new preferences must follow the repository's persistence conventions.
- Agree with the measured baseline on a practical runtime budget. Report any substantial slowdown and the evidence that justifies it; do not hide it behind an aggregate game average.

## Validation and completion

### Correctness and privacy

Add focused tests for the new algorithms and tactical cases above. Reuse existing regression fixtures where possible. At minimum, cover:

- Identical public observation/history and identical seed produce identical investigator decisions even if private Jack truth differs between consistent underlying states. Include hypothetical policy calls, not just top-level actions.
- Search clues versus arrest misses, negative-search timing, Coach intermediate visits, and correlated search answers.
- Special-token counts, Coach slot cost, blockers, discovery/reveal timing, and move-15 boundaries.
- Legal coordinated movement, team capture coverage, deterministic ties, and sampling recovery.

### Repository checks

Follow `AGENTS.md`. At the reviewed revision, the requested checks are `npm run lint`, `npm run build`, and `npm run test`. Use targeted tests during development and the full required checks for the final candidate. Exercise relevant AI-worker, refresh, undo/redo, and replay behavior when affected; use fresh QA ports and clean up as instructed. Report pre-existing failures separately rather than silently weakening tests.

### Strength and runtime

Run the paired held-out comparisons from Priority 0, including both sides against frozen opponents. Preserve representative successful and unsuccessful cases. Distinguish a verified tactical fix, a statistically supported strength improvement, and an inconclusive tournament result. Do not claim broad superiority from a small sample or from self-play outcomes alone.

### Final handoff

Provide:

1. The implemented changes and their main source entry points.
2. Correctness and application-test results.
3. Tournament commands, seeds/setup definitions, baseline and candidate revisions, and raw summary results.
4. Per-side runtime comparisons and notable worst cases.
5. Which proposals were retained, revised, rejected, or deferred, and why.
6. Updated README/report text consistent with the actual implementation.

## Source references

These links identify the reviewed implementation; inspect their current equivalents before editing.

- [Repository instructions](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/AGENTS.md)
- [Jack move selection](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/src/game/aiJack.ts)
- [Jack escape forecast](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/src/game/aiJackLookahead.ts)
- [Investigator belief and route policy](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/src/game/aiInvestigatorBelief.ts)
- [Investigator forecast and action evaluation](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/src/game/aiInvestigatorPlanning.ts)
- [Investigator movement planning](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/src/game/aiInvestigators.ts)
- [Public-information types and tactical helpers](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/src/game/investigatorTactics.ts)
- [Exact inference](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/src/game/inference.ts)
- [Headless simulation script](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/scripts/analyze-ai-playthroughs.mjs)
- [Existing investigator review and measurements](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/reports/ai-pursuit-review.md)
- [Existing Jack pacing review](https://github.com/jmegner/WhitehallMystery/blob/c3e9332c0bb0a85496be6131be00e4afce60b6ac/reports/ai-jack-pacing-review.md)
