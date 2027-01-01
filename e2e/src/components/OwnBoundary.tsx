'use client'

import { Component, type ReactNode } from 'react'

/** An error boundary the app wrote, which rsc-kit's own never hears from. */
export class OwnBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? <p id="own-fallback">This part did not load</p> : this.props.children
  }
}
