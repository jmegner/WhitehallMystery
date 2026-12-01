import { Component } from 'react'
import './MailQr.css'

// Key by the encoded content so a changed link never displays the previous code.
export default class QrImage extends Component<{ value: string | Uint8Array; alt: string }, { src: string; error: string }> {
  state = { src: '', error: '' }
  active = false
  componentDidMount() {
    this.active = true
    void import('./qrCodec').then(qr => qr.createQr(this.props.value)).then(src => {
      if (this.active) this.setState({ src })
    }).catch(error => { if (this.active) this.setState({ error: String(error.message ?? error) }) })
  }
  componentWillUnmount() { this.active = false }
  render() {
    return this.state.src ? <img className="mail-qr-image" src={this.state.src} alt={this.props.alt} />
      : <p role="status">{this.state.error || 'Generating QR code…'}</p>
  }
}
