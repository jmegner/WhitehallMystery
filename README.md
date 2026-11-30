Web implementation of Whitehall Mystery with emphasis on figuring out possibilities for you.

See [MULTIPLAYER.md](MULTIPLAYER.md) for local and Cloudflare online-multiplayer setup.

The footer shows the source commit (linked to GitHub), its committer timestamp,
and the build timestamp, displayed in RFC 3339 format in the viewer's local timezone
with a numeric UTC offset. Vite captures the underlying timestamps in UTC once per
build on both GitHub Pages and Cloudflare Pages; existing build commands need no extra setup.
The commit comes from `CF_PAGES_COMMIT_SHA`, `GITHUB_SHA`, or local Git, in that
order. Source archives without Git metadata display unavailable commit details.
In local development, the build timestamp is the dev server's startup time.

Worst crossing scores are calculated in a browser Web Worker so the map stays
usable while the numbers are computed. Changing the public evidence or the
next-turn perspective hides old scores until the new results arrive; returning
to an already calculated perspective restores its cached scores immediately.
The calculations still use exact public-evidence deduction.
Jack has the same **worst** checkbox, sharing its saved preference with the
investigator view. Its counts follow the selected public move type, like Jack's
maybes preview; AI-turn review and replay use the evidence at the recorded step.

After an Alley move, maybes outlines use bright blue for locations that could
need Alley from at least one possible pre-move origin. Alternating blue/gray
dashes mean no pre-move origin could reach that location by a legal Street move.
The comparison uses investigator blockers when Jack moved. Could-need outlines
preserve the existing pink new-location marking; definite outlines use only blue
and gray, with no pink. These annotations also appear in Jack's
Alley preview; they do not carry into the next-Street projection. Sprint filters
shown endpoints without treating its preferred prior routes as certain.

Finished games offer **Start replay**. Step through the results of each side’s
turn or jump between rounds, with Jack and his trail always visible. The usual
information checkboxes are available for the side being viewed. Muted, opaque
investigator pieces mark their starting positions; when a starting crossing is occupied at
the end of the turn, an outline in the starting piece’s color surrounds the ending
piece instead. Replay keeps the completed game unchanged and remembers your
viewing position when you refresh.

## Testing

Run `npm run lint`, `npm run build`, and `npm run test` for the full checks.
The default By Mail replay uses a deterministic full game that covers Street,
Coach, Alley, Boat, searches, arrests and passes, alongside a separate three-round
Jack victory. Run `npm run test:replay-stress` for the broader 35-seed replay sweep.
`npm run test:e2e` builds and serves the production client against a real local
Worker, using fresh ports and isolated rate-limit quotas. Its client build goes
under `node_modules/.cache/whitehall-e2e`, leaving deployment output untouched.
Both servers stop when the run ends.
Parallelism is capped at six workers and half the available CPU capacity
(four workers in development mode); override it with `--workers` when profiling.

Normal E2E runs keep failure screenshots and error context. Traces and optional
review images are enabled with `npm run test:e2e:diagnostic`; successful traces
are discarded. QR screenshots used as test inputs are always taken. Narrow a
diagnostic run with a file or `--grep`, for example:

```sh
npm run test:e2e:diagnostic -- tests/e2e/floatingMapControls.spec.ts --grep "starting a search"
```

Set `PLAYWRIGHT_DEV_SERVER=1` to exercise Vite's development server and React's
development checks instead. In PowerShell:

```powershell
$env:PLAYWRIGHT_DEV_SERVER = '1'
npm run test:e2e
Remove-Item Env:PLAYWRIGHT_DEV_SERVER
```

To benchmark, pass `--reporter=json` and set `PLAYWRIGHT_JSON_OUTPUT_FILE` to an
output path. The report includes total elapsed time, individual test durations,
and failures. Compare repeated runs with the same worker count; startup, font
downloads, and rate-limit window boundaries can affect individual timings.

## Versus AI

Choose **New game → Versus AI**, then play Jack or control all three investigators.
Games and roles are saved locally, including turns interrupted by a refresh. The
opponent runs in a Web Worker; leaving the board cancels pending computation and
resuming restarts it. Undo and Undo Side can rewind either side, including during
AI computation and after game over. The AI pauses when reviewing its earlier
actions, including after refresh. Redo restores recorded actions; Resume AI turn
or a new human action continues from that point and replaces the undone future.

Jack rates legal street and special routes for safety, mobility, discovery progress,
recent revisits and the 15-move deadline. Backtracking is permitted and special
tokens carry a conservation cost. His start is selected by scoring the first move
from each discovery after investigator deployment. He estimates arrest pressure
from the public evidence each move type would produce. Concentrated investigator
belief makes an exposed route riskier, and physical reach retains a minimum cost.

Jack also looks one investigator movement turn ahead. It considers coordinated
legal positions that close streets or threaten exits, then penalizes destinations
that can leave him trapped or without a safe next move. The forecast respects
alternate street paths, remaining special tokens, Coach costs and discovery round
resets. It retains every reachable blocking crossing and six pressure candidates
plus staying put per piece; it is a short defensive forecast, not a full-game search.

Both AIs randomize tied movement decisions. Jack may choose routes within half a
scoring point of the best. Investigators use pursuit to break ties in the team
score. Each AI turn is seeded from the saved game ID and public state, so
refreshing a pending turn doesn't reroll it.

The investigators use public evidence only. They check guaranteed coordinated
arrests first. A shortlist of six crossings per piece includes options for
blocking routes and covering gaps the other pieces leave. A one-move forecast
screens legal joint layouts before the best 48 receive a two-move evaluation.
The score rewards arrests, information and coverage, with less credit for
investigators who cover the same area. The route model uses the announced move
types and samples compatible trails to estimate possible search answers.

The forecast considers available special moves when Jack can use one to escape
nearby pressure or when every Street reply loses. It accounts for the remaining
tokens and Coach's two-slot cost. Possible discovery arrivals branch by the
estimated chance of a reveal, and only the reveal branch resets the clock.
Projected reveals update the odds of discoveries in the remaining quadrants
using the joint discovery-set prior.
Strategic planning drops locations that fail an optimistic deadline bound.
Exact deduction and the displayed possibilities use the full public evidence.

During the action phase the AI compares arrests, searches and passing. An arrest
hit ends the game and a miss removes that current location. A search checks the
trail and a positive result ends the investigator's action. The AI recalculates
from the public evidence after each real answer. The forecast probabilities are
heuristic estimates of Jack's play. See the [AI experiment report](reports/ai-experiments.md)
for the head-to-head results and replay commands.

Discovery difficulty matches [Tim Jeanes's Whitehall Mystery Randomizer](https://whitehallmystery.com/):
the Easy threshold is 4.212505796. Its location/connectivity data and fractional
trip costs are stored in `src/data/whitehall/aiDiscovery.json`; the sampler also
uses its reduced selection frequency for location 130. Refresh that factual data
with `node scripts/update-ai-discovery-data.mjs`. Gameplay requires no connection
to the randomizer. Its difficulty distances intentionally remain separate from
this project's corrected game board.

## Updating map connections

After editing connections or marker coordinates in `image_tools/wm_helper`,
propagate those JSONL edits to `src/data/whitehall`, then run
`npm run generate:alley-groups`. This recalculates the enclosed alley boundaries
(excluding the outside and water faces), updates `alley_groups.jsonl` in both
directories, and regenerates the TypeScript map data used by the website and
Worker. `npm run check:map-data` also checks these calculations during builds.
The read-only `node scripts/inspect-map-changes.mjs [git-ref]` comparison reports
connection/group changes against a commit (default `HEAD`), including group
numbers and whether the helper and game copies agree.

Connection/alley changes affect movement legality: deploy the Worker as well as
the website and refresh both players. Old online/By Mail histories containing
now-illegal moves may fail replay validation; they are not silently rewritten.
