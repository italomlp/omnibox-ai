import { PROVIDER_DEFAULT_URLS } from '../../config/providers'

export const HOST_PATH = '/omnibox-host'

const STATUS_TIMEOUT_MS = 10_000
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

export interface OllamaCloudStatusResult {
  verified: boolean
  cloudDisabled: boolean | null
  error?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function createAbortError(): DOMException {
  return new DOMException('The request was aborted.', 'AbortError')
}

function getCurrentHttpOrigin(): string | null {
  if (typeof window === 'undefined' || !window.location?.origin) return null
  try {
    const parsed = new URL(window.location.origin)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin
    }
  } catch {
    return null
  }
  return null
}

/**
 * Returns true when the current page is served over `http:` or `https:`.
 */
export function isHttpPageOrigin(): boolean {
  return getCurrentHttpOrigin() !== null
}

/**
 * Returns true iff the current page origin is http(s) and `baseUrl` is strictly
 * `${window.location.origin}/omnibox-host` (with optional single trailing slash,
 * and no extra path segments, query string, fragment, or userinfo).
 */
export function isSameOriginHostBaseUrl(baseUrl: string): boolean {
  const currentOrigin = getCurrentHttpOrigin()
  if (!currentOrigin) return false
  const trimmed = baseUrl.trim()
  if (!/^https?:\/\/[^/?#\\@]+\/omnibox-host\/?$/i.test(trimmed)) return false

  try {
    const parsed = new URL(trimmed)
    const normalizedPath = parsed.pathname.endsWith('/')
      ? parsed.pathname.slice(0, -1)
      : parsed.pathname
    return (
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash &&
      parsed.origin === currentOrigin &&
      normalizedPath === HOST_PATH
    )
  } catch {
    return false
  }
}

/**
 * Returns true if `requestUrl` targets the same-origin `/omnibox-host/v1/chat/completions`
 * endpoint.
 */
export function isSameOriginHostChatUrl(requestUrl: string): boolean {
  const suffix = '/v1/chat/completions'
  const trimmed = requestUrl.trim()
  if (!trimmed.endsWith(suffix)) return false
  return isSameOriginHostBaseUrl(trimmed.slice(0, -suffix.length))
}

/**
 * Resolves and validates an Ollama base URL for Privacy Hard-Drop Mode.
 *
 * Allows ONLY:
 * 1. Direct loopback root (`http(s)://(localhost|127.0.0.1|[::1])(:port)?/?`,
 *    with no path, query, fragment, or userinfo).
 * 2. Exact same-origin OmniBox Host proxy (`${window.location.origin}/omnibox-host`
 *    with optional trailing slash).
 */
export function resolvePrivateOllamaBaseUrl(baseUrl: string): string {
  const address = (baseUrl || PROVIDER_DEFAULT_URLS.ollama).trim()

  if (isSameOriginHostBaseUrl(address)) {
    const currentOrigin = getCurrentHttpOrigin()
    if (currentOrigin) {
      return `${currentOrigin}${HOST_PATH}`
    }
  }

  try {
    const url = new URL(address)
    if (
      /^https?:\/\/[^/?#\\@]+\/?$/i.test(address) &&
      !url.username &&
      !url.password &&
      LOOPBACK_HOSTS.has(url.hostname)
    ) {
      return url.origin
    }
  } catch {
    // Malformed addresses fall through to the privacy error.
  }

  throw new Error(
    'Privacy mode requires a localhost Ollama address or the same-origin OmniBox Host proxy (/omnibox-host). Use a direct loopback URL or /omnibox-host without extra paths, queries, or fragments.',
  )
}

/**
 * Checks `${baseUrl}/api/status` to verify whether Ollama cloud routing is disabled
 * (`cloud.disabled === true`).
 */
export async function checkOllamaCloudStatus(
  baseUrl: string,
  signal?: AbortSignal,
): Promise<OllamaCloudStatusResult> {
  const checkCancellation = () => {
    if (signal?.aborted) throw createAbortError()
  }
  checkCancellation()

  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, '')
  const controller = new AbortController()
  let timedOut = false
  const abortFromCaller = () => controller.abort()
  signal?.addEventListener('abort', abortFromCaller, { once: true })
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, STATUS_TIMEOUT_MS)

  try {
    const response = await fetch(`${normalizedBaseUrl}/api/status`, {
      method: 'GET',
      cache: 'no-store',
      credentials: isSameOriginHostBaseUrl(normalizedBaseUrl) ? 'same-origin' : 'omit',
      redirect: 'error',
      signal: controller.signal,
    })

    if (response.redirected) {
      return {
        verified: false,
        cloudDisabled: null,
        error: 'Ollama status request was redirected.',
      }
    }

    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.toLowerCase().includes('text/html')) {
      return {
        verified: false,
        cloudDisabled: null,
        error: 'Received an HTML page instead of Ollama /api/status.',
      }
    }

    if (!response.ok) {
      return {
        verified: false,
        cloudDisabled: null,
        error: `Ollama /api/status returned HTTP ${response.status}.`,
      }
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      return {
        verified: false,
        cloudDisabled: null,
        error: 'Ollama /api/status returned invalid JSON.',
      }
    }

    if (!isRecord(payload) || !isRecord(payload.cloud)) {
      return {
        verified: false,
        cloudDisabled: null,
        error: 'Ollama /api/status did not report cloud status.',
      }
    }

    if (payload.cloud.disabled === true) {
      return { verified: true, cloudDisabled: true }
    }

    if (payload.cloud.disabled === false) {
      return {
        verified: true,
        cloudDisabled: false,
        error: 'Ollama cloud routing is enabled.',
      }
    }

    return {
      verified: false,
      cloudDisabled: null,
      error: 'Ollama /api/status returned an invalid cloud status.',
    }
  } catch {
    checkCancellation()
    return {
      verified: false,
      cloudDisabled: null,
      error: timedOut
        ? 'Timed out while checking Ollama /api/status.'
        : 'Could not reach Ollama /api/status.',
    }
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abortFromCaller)
    controller.abort()
  }
}

/**
 * Throws an actionable error unless `${baseUrl}/api/status` confirms
 * `cloud.disabled === true`.
 */
export async function requireOllamaCloudDisabled(
  baseUrl: string,
  signal?: AbortSignal,
): Promise<void> {
  const status = await checkOllamaCloudStatus(baseUrl, signal)
  if (signal?.aborted) throw createAbortError()

  if (status.cloudDisabled !== true) {
    throw new Error(
      'Privacy mode could not verify that Ollama cloud is disabled. Set OLLAMA_NO_CLOUD=1 and restart Ollama (or your OmniBox Host Ollama container). Check that Ollama is running and OLLAMA_ORIGINS allows this app. If /api/status is unsupported, update Ollama or use WebLLM.',
    )
  }
}
