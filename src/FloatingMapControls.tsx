import type { ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { activeInvestigatorColor, jackMoveReadyToConfirm, legalJackDestinations } from './game/gameEngine'
import { movementLabel } from './game/inference'
import { isInvestigatorReview } from './game/remoteHistory'
import { INVESTIGATOR_ORDER, type GameAction, type GameState, type JackMoveType } from './game/types'
import { useBoardPanelViewport } from './useBoardPanelViewport'
import { focusBoardPiece } from './focusBoardPiece'
import { floatingTurnSummary } from './floatingTurnSummary'
import type { PlayerView } from './game/history'
import { boardZoomRegion, zoomToBoardRegion } from './boardZoom'
import { rememberBoardViewport, useSavedBoardViewport } from './useSavedBoardViewport'
import ReplayNavigation, { type ReplayNavigationProps } from './ReplayNavigation'

const MOVE_TYPES: JackMoveType[] = ['normal', 'coach', 'alley', 'boat']
const ANALYSIS_TOGGLE_NAMES = ['future', 'maybes', 'alt', 'next', 'sprint'] as const

interface AnalysisToggle {
  checked: boolean
  title: string
  onChange: (checked: boolean) => void
}

interface Props {
  panel: HTMLElement | null
  gameId: string
  state: GameState
  side: PlayerView
  dispatch: (action: GameAction) => void
  onUndo: () => void
  canUndo: boolean
  sameDevice: boolean
  crossViewUndo: boolean
  waiting: boolean
  endTurnLabel?: string
  canContinueFromMap: boolean
  onTypicalDeployment?: () => void
  onNorthDeployment?: () => void
  possibleLocationCount?: number
  analysisToggles?: Partial<Record<(typeof ANALYSIS_TOGGLE_NAMES)[number], AnalysisToggle>>
  pastRoundControl?: ReactElement
  replay?: ReplayNavigationProps
}

export default function FloatingMapControls({ panel, gameId, state, side, dispatch, onUndo, canUndo, sameDevice, crossViewUndo, waiting, endTurnLabel, canContinueFromMap, onTypicalDeployment, onNorthDeployment, possibleLocationCount, analysisToggles, pastRoundControl, replay }: Props) {
  const zoomRegion = boardZoomRegion(state)
  const reviewingSameDeviceTurn = sameDevice && state.stage === 'investigatorTurnResult'
  const viewport = useBoardPanelViewport(panel, !!replay || !!zoomRegion || !!pastRoundControl || reviewingSameDeviceTurn)
  useSavedBoardViewport(panel, gameId)
  if (waiting && !analysisToggles?.future) return null
  const stage = replay || waiting ? undefined : state.stage
  const investigator = stage === 'investigatorMove' || stage === 'investigatorAction'
    ? activeInvestigatorColor(state) : undefined
  let controls
  let rightControls
  const showInvestigatorUndo = (stage === 'investigatorMove' && (sameDevice || investigator !== 'yellow')) ||
    (stage === 'investigatorAction' && (sameDevice || (investigator === 'yellow' && state.checkedThisAction.length === 0))) ||
    (stage === 'investigatorTurnResult' && reviewingSameDeviceTurn)
  const investigatorUndo = showInvestigatorUndo &&
    <button type="button" className="secondary-button" disabled={!canUndo}
      title={crossViewUndo ? 'Undo and return to the previous Jack turn' : stage === 'investigatorMove' && investigator !== 'yellow'
        ? 'Undo the previous investigator’s move' : 'Undo the last action'}
      onClick={onUndo}>{crossViewUndo ? 'Undo!' : 'Undo'}</button>
  const floatingResults = !replay && canContinueFromMap && viewport && viewport.scale > 1
  if (!replay && (floatingResults || endTurnLabel)) {
    controls = <>
      {isInvestigatorReview(state) && INVESTIGATOR_ORDER.map(color => <button key={color} type="button"
        className="secondary-button" data-focus-investigator={color} disabled={!state.investigatorPositions[color]}
        aria-label={`Focus ${color} investigator`} title={`Center the map on the ${color} investigator`}
        onClick={() => {
          const piece = panel?.querySelector<SVGCircleElement>(`.investigator-piece.${color} circle:not(.active-investigator-ring)`)
          if (panel && piece) focusBoardPiece(panel, piece)
        }}>{color[0]?.toUpperCase()}</button>)}
      <button type="button" className="primary-button"
        title="Finish reviewing the results and continue to the next turn"
        onClick={() => dispatch({ type: 'continueHandoff' })}>{floatingResults ? 'End Turn' : endTurnLabel}</button>
    </>
  } else if (stage === 'jackDiscoverySetup') {
    controls = <button type="button" className="primary-button" disabled={state.discoveryLocations.length !== 4}
      title={state.discoveryLocations.length === 4 ? 'Confirm the four selected discovery locations'
        : `Choose one white location in each quadrant before submitting (${state.discoveryLocations.length}/4 selected)`}
      onClick={() => dispatch({ type: 'confirmDiscoveries' })}>Submit disc. locations</button>
  } else if (stage === 'jackMove') {
    if (state.jackMoveSelection.type === 'coach' && state.jackMoveSelection.path.length > 0) {
      rightControls = <button type="button" className="secondary-button" disabled={!canUndo}
        title={`Undo the ${state.jackMoveSelection.path.length === 1 ? 'first' : 'second'} Coach location choice`} onClick={onUndo}>Undo</button>
    }
    // Start from an empty draft, including when halfway through a Coach route.
    // A remaining tile is insufficient: there must be a legal destination too.
    const types = MOVE_TYPES.filter(type => legalJackDestinations({ ...state, jackMoveSelection: { type, path: [] } }).length > 0)
    const current = state.jackMoveSelection.type
    const next = types[(types.indexOf(current) + 1) % types.length]
    controls = <>
      {types.length > 1 && next && <button type="button" className="secondary-button"
        aria-label={`Cycle move type: ${movementLabel(current)}`}
        title={`Change to ${movementLabel(next)}`}
        onClick={() => dispatch({ type: 'setJackMoveType', moveType: next })}>
        {movementLabel(current)} <span aria-hidden="true">↻</span>
      </button>}
      <button type="button" className="primary-button" disabled={!jackMoveReadyToConfirm(state)}
        title="Confirm the selected move" onClick={() => dispatch({ type: 'confirmJackMove' })}>Submit</button>
    </>
  } else if (stage === 'investigatorSetup' && onTypicalDeployment) {
    controls = <>
      <button type="button" className="primary-button"
        title="Place all three investigators at the AI’s usual starting crossings" onClick={onTypicalDeployment}>Typical</button>
      {onNorthDeployment && <button type="button" className="primary-button"
        title="Deploy in the north: Yellow at JD, Blue at JH, Red at JC" onClick={onNorthDeployment}>North</button>}
    </>
  } else if (stage === 'investigatorAction') {
    const mode = state.inspectorActionMode === 'arrest' ? 'Arrest' : 'Search'
    controls = state.checkedThisAction.length === 0 && <button type="button" className={mode === 'Arrest' ? 'danger-button' : 'secondary-button'}
        aria-label={`Toggle search/arrest: ${mode}`}
        title={`Change to ${mode === 'Search' ? 'Arrest' : 'Search'}`}
        onClick={() => dispatch({ type: 'setInspectorActionMode', mode: mode === 'Search' ? 'arrest' : 'search' })}>
        {mode} <span aria-hidden="true">↔</span>
      </button>
    rightControls = <button type="button" className="secondary-button"
      title={state.checkedThisAction.length ? 'End this investigator’s search' : 'Pass this investigator’s action'}
      onClick={() => {
        const next = investigator === 'yellow' ? 'blue' : investigator === 'blue' ? 'red' : 'yellow'
        dispatch({ type: 'passInspectorAction' })
        // Use the next color explicitly: Red ends the phase, but still focuses Yellow.
        // Scroll the circle rather than its SVG group for Firefox compatibility.
        panel?.querySelector(`.investigator-piece.${next} circle`)?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      }}>Pass</button>
  }

  const prompt = canContinueFromMap && !floatingResults
    ? <div className="map-continue-prompt">Results shown · Click anywhere on the map to continue</div> : null
  const renderAnalysisToggle = (name: (typeof ANALYSIS_TOGGLE_NAMES)[number]) => {
    const toggle = analysisToggles?.[name]
    return toggle && <button key={name} type="button" aria-pressed={toggle.checked}
      title={toggle.title} onPointerDown={event => event.preventDefault()}
      onClick={() => toggle.onChange(!toggle.checked)}>{name}</button>
  }
  // The CSS breakpoint matches the control panel's single-column layout. This
  // fallback stays anchored to the map; viewport-filling board panels use the portal.
  if (!viewport) return <>{prompt}{analysisToggles?.future && <div className="floating-analysis-controls map-future-control"
    role="group" aria-label="Floating analysis controls">{renderAnalysisToggle('future')}</div>}
  {(controls || rightControls) && <div className="floating-map-controls map-top-controls" data-investigator={investigator}
    role="group" aria-label="Floating map controls">
    {controls}
    {rightControls}
  </div>}
  {investigatorUndo && <div className="floating-map-controls map-bottom-controls" data-investigator={investigator}
    role="group" aria-label="Floating undo control">{investigatorUndo}</div>}</>
  if (investigatorUndo) controls = <>{controls}{investigatorUndo}</>
  const touchZoomRegion = viewport.touchOverview ? zoomRegion : null
  const hasBottomControls = !waiting && (replay || controls || rightControls || viewport.hasActivePiece || touchZoomRegion)
  if (!pastRoundControl && !hasBottomControls && !analysisToggles?.future) return prompt
  const summary = hasBottomControls ? floatingTurnSummary(state, side) : undefined
  return <>{prompt}{createPortal(<>
  <div className="floating-map-topbar"
    style={{ left: viewport.left, top: viewport.top, maxWidth: viewport.width,
      transform: `translateX(-50%) scale(${1 / viewport.scale})` }}>
    {summary && <output className="floating-turn-summary" aria-label="Floating turn summary" title={summary.description}>
      {replay && 'Replay '}{summary.text}
      {possibleLocationCount !== undefined && <>{' '}<span className="floating-possible-count" title="Possible Jack locations">{possibleLocationCount}</span></>}
    </output>}
    {analysisToggles && <div className="floating-analysis-controls" role="group" aria-label="Floating analysis controls">
      {ANALYSIS_TOGGLE_NAMES.filter(name => !waiting || name === 'future').map(renderAnalysisToggle)}
    </div>}
    {pastRoundControl && <>
      {state.result && <output className="floating-game-result" aria-label="Game winner">
        {state.result.winner === 'jack' ? 'Jack wins' : 'Investigators win'}
      </output>}
      {pastRoundControl}
    </>}
  </div>
  {hasBottomControls && <div className="floating-map-controls" data-investigator={investigator} role="group" aria-label="Floating map controls"
    style={{ left: viewport.left, top: viewport.bottom, width: viewport.width,
      transform: `translate(-50%, -100%) scale(${1 / viewport.scale})` }}>
    {touchZoomRegion ? <div className="floating-control-cluster floating-controls-left"><button type="button" className="secondary-button"
      title="Zoom to the map area relevant to the current phase"
      onPointerDown={event => event.preventDefault()}
      onClick={() => {
        if (panel) void zoomToBoardRegion(panel, touchZoomRegion).then(() => rememberBoardViewport(gameId))
      }}>Zoom</button></div>
    : viewport.hasActivePiece && <div className="floating-control-cluster floating-controls-left"><button type="button" className="secondary-button"
      title="Center on the active piece while keeping the floating controls visible"
      onClick={() => {
        const piece = panel?.querySelector<SVGElement>('[data-active-playing-piece] circle')
        if (panel && piece) focusBoardPiece(panel, piece)
      }}>
      Focus {investigator ? investigator[0].toUpperCase() : 'J'}
    </button></div>}
    {controls && <div className="floating-control-cluster floating-controls-center">{controls}</div>}
    {replay && <div className="floating-control-cluster floating-controls-center floating-replay-controls"
      role="group" aria-label="Floating replay controls">
      <ReplayNavigation {...replay} compact />
    </div>}
    {rightControls && <div className="floating-control-cluster floating-controls-right">{rightControls}</div>}
  </div>}</>, document.body)}</>
}
