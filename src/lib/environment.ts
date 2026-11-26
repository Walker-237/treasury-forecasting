/**
 * Detects whether the app is actually running inside the Power Apps host
 * versus standalone locally (`npm run dev` / `vite preview` opened directly
 * in a browser tab).
 *
 * This can't be derived from the Power Platform SDK's `initialize()`
 * resolving: it posts a handshake message to `window.parent` and returns
 * immediately without waiting for a reply, so it resolves successfully even
 * with no host listening. A real (non-mock) SharePoint call made outside
 * Power Apps doesn't reject either in that case — it just hangs forever
 * waiting for a reply that will never come.
 *
 * Power Apps always renders code apps inside an iframe whose parent
 * implements that postMessage protocol; a standalone local tab is never
 * framed. That's the only cheap, synchronous signal available, so every
 * data hook checks this instead of relying on the SDK's own promise.
 */
export function isPowerAppsEnvironment(): boolean {
  return typeof window !== 'undefined' && window.self !== window.top
}
