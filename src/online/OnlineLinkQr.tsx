import { useId, useState, type ReactNode } from 'react'
import QrImage from '../QrImage'
import { loadBooleanPreference, saveBooleanPreference } from '../game/persistence'

export default function OnlineLinkQr({ url, kind, children }: { url: string; kind: 'invitation' | 'resume'; children: ReactNode }) {
  const storageKey = `whitehall-mystery.online.${kind}-qr-expanded`
  const [expanded, setExpanded] = useState(() => {
    try { return loadBooleanPreference(localStorage, storageKey) } catch { return false }
  })
  const id = useId()
  const label = kind === 'invitation' ? 'invitation' : 'same-side'
  return <div className="mail-qr">
    <div className="button-row">
      {children}
      <button type="button" aria-expanded={expanded} aria-controls={id}
        title={`${expanded ? 'Hide' : 'Show'} a QR code for ${kind === 'invitation' ? 'your opponent to open this invitation' : 'you to resume this side on another device'}`}
        onClick={() => {
          setExpanded(!expanded)
          try { saveBooleanPreference(localStorage, storageKey, !expanded) } catch { /* Storage may be unavailable. */ }
        }}>{expanded ? 'Hide' : 'Show'} {label} QR code</button>
    </div>
    {expanded && <div id={id}>
      <p>{kind === 'invitation' ? 'Your opponent can scan this code with their camera app to open the invitation.' : 'Scan this code with your other device’s camera app to resume playing your side.'}</p>
      <QrImage key={url} value={url} alt={kind === 'invitation' ? 'Online invitation QR code' : 'Online same-side resume QR code'} />
    </div>}
  </div>
}
