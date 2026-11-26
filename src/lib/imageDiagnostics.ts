/**
 * Temporary diagnostic for the "brand images broken in the deployed app"
 * investigation — logs exactly which URL the browser tried and whether it
 * actually loaded, so it can be root-caused from the console instead of
 * digging through DevTools' Network/Elements panels by hand.
 */

/** For plain <img> tags — wire directly to onError. */
export function logImageError(label: string) {
  return (e: React.SyntheticEvent<HTMLImageElement, Event>) => {
    console.error(`[image-diagnostic] "${label}" failed to load`, {
      attemptedSrc: e.currentTarget.src,
      baseURI: document.baseURI,
      pageUrl: window.location.href,
    })
  }
}

/**
 * For CSS background-image usages, which never fire a DOM onError — does a
 * real network preload of the given URL and logs the outcome either way.
 */
export function checkImage(label: string, url: string): void {
  const img = new Image()
  img.onload = () => {
    console.info(`[image-diagnostic] "${label}" loaded fine`, { url })
  }
  img.onerror = () => {
    console.error(`[image-diagnostic] "${label}" failed to load`, {
      url,
      baseURI: document.baseURI,
      pageUrl: window.location.href,
    })
  }
  img.src = url
}
