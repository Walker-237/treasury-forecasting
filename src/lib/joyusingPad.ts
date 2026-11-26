/**
 * Bridge to a Joyusing M06S-series signature pad (branded e.g. SP550). Once
 * the vendor's local service (M06SServer.exe, shipped in M06SEnServer/ at
 * the repo root — SDK, demo, reference manual) is installed and running, it
 * exposes a WebSocket API on ws://localhost:1868 that any page on the
 * machine can talk to, pad plugged in or not.
 *
 * IMPORTANT: the printed reference manual (M06SEnServer/Document/
 * SignaturePad_SDK_ReferenceManual.pdf) documents responses shaped like
 * {"iRet":0,...}. That is NOT what the server actually sends — verified
 * live against the real running M06SServer.exe (both from the vendor's own
 * demo, M06SEnServer/Demo/Demo+Finger-en.html, and from this app's real
 * http://localhost Vite origin): every response is
 * {"Type":"<command>","Result":0|-1,"ErrorMsg":"...", ...extra fields}.
 * Result 0 is success; anything else is failure, with ErrorMsg carrying why
 * (e.g. "connect error" when no pad is plugged into the machine at all).
 * Trust this file's shape over the PDF if they ever conflict again.
 */

const PAD_WS_URL = 'ws://localhost:1868'
const COMMAND_TIMEOUT_MS = 8000
/**
 * Local scratch path the server also writes the signature bitmap to — we
 * never read it back (SignatureBase64 in the closeDevice response is what we
 * use), but openDevice's API requires a path. Mirrors the vendor's own demo
 * default (`c://1.png`) since that's the one pattern actually verified to be
 * accepted by the server.
 */
const SCRATCH_SAVE_PATH = 'c://demo_signature.png'

interface PadResponse {
  Type: string
  Result: number
  ErrorMsg?: string
  [key: string]: unknown
}

interface Waiter {
  resolve: (response: PadResponse) => void
  reject: (error: Error) => void
}

let socket: WebSocket | null = null
let socketReady: Promise<WebSocket> | null = null
const pendingByType = new Map<string, Waiter>()

function rejectAllPending(message: string) {
  for (const waiter of pendingByType.values()) waiter.reject(new Error(message))
  pendingByType.clear()
}

function handleMessage(event: MessageEvent<string>) {
  let parsed: PadResponse
  try {
    parsed = JSON.parse(event.data)
  } catch {
    return
  }
  const waiter = pendingByType.get(parsed.Type)
  if (!waiter) return
  pendingByType.delete(parsed.Type)
  waiter.resolve(parsed)
}

function connect(): Promise<WebSocket> {
  if (socket && socket.readyState === WebSocket.OPEN) return Promise.resolve(socket)
  if (socketReady) return socketReady

  socketReady = new Promise((resolve, reject) => {
    if (typeof WebSocket === 'undefined') {
      reject(new Error('WebSocket indisponible dans cet environnement.'))
      return
    }
    const ws = new WebSocket(PAD_WS_URL)

    const onOpen = () => {
      socket = ws
      resolve(ws)
    }
    const onError = () => {
      socketReady = null
      reject(
        new Error(
          "Impossible de joindre le service du pad de signature (M06SServer) sur ws://localhost:1868. Vérifiez qu'il est bien installé et lancé.",
        ),
      )
    }
    const onClose = () => {
      socket = null
      socketReady = null
      rejectAllPending('La connexion au pad de signature a été interrompue.')
    }

    ws.addEventListener('open', onOpen, { once: true })
    ws.addEventListener('error', onError, { once: true })
    ws.addEventListener('close', onClose)
    ws.addEventListener('message', handleMessage)
  })

  return socketReady
}

/** Sends a raw command string (e.g. "getDeviceInfo()") and waits for the response whose Type matches `type` (e.g. "getDeviceInfo"). */
async function sendCommand(command: string, type: string): Promise<PadResponse> {
  const ws = await connect()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingByType.delete(type)
      reject(new Error(`Le pad de signature n'a pas répondu à temps (${type}).`))
    }, COMMAND_TIMEOUT_MS)
    pendingByType.set(type, {
      resolve: (response) => {
        clearTimeout(timer)
        resolve(response)
      },
      reject: (error) => {
        clearTimeout(timer)
        reject(error)
      },
    })
    ws.send(command)
  })
}

function translateError(errorMsg: string | undefined, action: string): string {
  if (errorMsg && /connect error/i.test(errorMsg)) {
    return "Aucun pad de signature détecté. Vérifiez qu'il est bien branché en USB."
  }
  return errorMsg ? `${action} : ${errorMsg}` : `Échec — ${action}.`
}

function assertSuccess(response: PadResponse, action: string): void {
  if (response.Result !== 0) {
    throw new Error(translateError(response.ErrorMsg, action))
  }
}

export interface PadDeviceInfo {
  vendor: string
  product: string
  serial: string
}

/** Confirms the local bridge service is reachable and a pad is actually plugged in. */
export async function getPadDeviceInfo(): Promise<PadDeviceInfo> {
  const response = await sendCommand('getDeviceInfo()', 'getDeviceInfo')
  assertSuccess(response, 'Connexion au pad')
  return {
    vendor: typeof response.Vendor === 'string' ? response.Vendor : '',
    product: typeof response.Product === 'string' ? response.Product : '',
    serial: typeof response.Serial === 'string' ? response.Serial : '',
  }
}

/** Opens the pad for a new signature — call once before the person starts signing. */
export async function openPadDevice(): Promise<void> {
  const response = await sendCommand(`openDevice(${SCRATCH_SAVE_PATH})`, 'openDevice')
  assertSuccess(response, 'Ouverture du pad')
}

/** Clears whatever's currently drawn on the pad's screen, without ending the session. */
export async function clearPadScreen(): Promise<void> {
  const response = await sendCommand('clearScreen()', 'clearScreen')
  assertSuccess(response, 'Effacement du pad')
}

/** Ends the signing session and returns the drawn signature as a data URL — throws if nothing was drawn. */
export async function closePadDeviceAndGetSignature(): Promise<string> {
  const response = await sendCommand('closeDevice()', 'closeDevice')
  assertSuccess(response, 'Récupération de la signature')
  const base64 = typeof response.SignatureBase64 === 'string' ? response.SignatureBase64 : ''
  if (!base64) {
    throw new Error("Aucune signature n'a été tracée sur le pad. Signez d'abord sur son écran, puis validez.")
  }
  // The vendor's own demo labels this "image/jpeg", but the bytes actually
  // returned by the real server are PNG (verified live: base64 starts with
  // iVBORw0KGgo, the PNG magic number) — most browsers sniff content and
  // render it as PNG regardless, but label it correctly for anything that
  // takes the declared MIME type at face value (e.g. saving the file).
  return `data:image/png;base64,${base64}`
}

/** Best-effort release of the pad session — used on cleanup/cancel, failures are silently ignored. */
export function closePadDeviceQuietly(): void {
  sendCommand('closeDevice()', 'closeDevice').catch(() => {})
}
