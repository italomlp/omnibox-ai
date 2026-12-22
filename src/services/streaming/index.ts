export type {
  LLMRequest,
  StreamCallbacks,
  ProviderRequestConfig,
  OpenAIRequestBody,
  GeminiRequestBody,
  AnthropicRequestBody,
  ProviderId,
} from './types'

export { OllamaCORSException, AnthropicCORSException } from './errors'
export { buildProviderRequest } from './buildProviderRequest'
export { parseOpenAIChunk, parseGeminiChunk, parseAnthropicChunk, getChunkParser } from './parsers'
export { executeSSEStream } from './executeSSEStream'

// ---------------------------------------------------------------------------
// Re-imports for streamLLM implementation
// ---------------------------------------------------------------------------

import type { LLMRequest, StreamCallbacks, ProviderId } from './types'
import { buildProviderRequest } from './buildProviderRequest'
import { getChunkParser } from './parsers'
import { executeSSEStream } from './executeSSEStream'
import { evaluateExecutionPolicy, type ExecutionPolicyContext } from '../execution'
import { PROVIDER_DEFAULT_URLS } from '../../config/providers'

interface StreamConfig {
  apiKey: string
  baseUrl: string
  selectedModel: string
}

function getPrivateOllamaOrigin(baseUrl: string): string {
  const address = (baseUrl || PROVIDER_DEFAULT_URLS.ollama).trim()
  try {
    const url = new URL(address)
    if (/^https?:\/\/[^/?#\\]+\/?$/i.test(address) && !url.username && !url.password && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      return url.origin
    }
  } catch { /* Malformed addresses fall through to the privacy error. */ }
  throw new Error('Privacy mode requires a localhost Ollama address. Use the daemon URL without a path, query, or fragment.')
}

async function requireOllamaCloudDisabled(origin: string, signal?: AbortSignal): Promise<void> {
  const checkCancellation = () => {
    if (signal?.aborted) throw new DOMException('The request was aborted.', 'AbortError')
  }
  checkCancellation()

  const controller = new AbortController()
  const abortFromCaller = () => controller.abort()
  signal?.addEventListener('abort', abortFromCaller, { once: true })
  const timeout = setTimeout(() => controller.abort(), 10_000)
  let cloudDisabled = false
  try {
    const response = await fetch(`${origin}/api/status`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    })
    if (response.ok && !response.redirected) {
      const status = await response.json() as { cloud?: { disabled?: unknown } } | null
      cloudDisabled = status?.cloud?.disabled === true
    }
  } catch {
    checkCancellation()
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abortFromCaller)
    controller.abort()
  }

  checkCancellation()
  if (!cloudDisabled) {
    throw new Error('Privacy mode could not verify that Ollama cloud is disabled. Set OLLAMA_NO_CLOUD=1 and restart Ollama. Check that Ollama is running and OLLAMA_ORIGINS allows this app. If /api/status is unsupported, update Ollama or use WebLLM.')
  }
}

/**
 * Unified entry point that replaces `StreamingClient.stream()`.
 *
 * Orchestrates request building → parser selection → SSE execution in a
 * single call.  WebGPU is intentionally rejected here — callers must use
 * the `useWebLLM` hook for local inference.
 */
export async function streamLLM(
  provider: ProviderId,
  config: StreamConfig,
  request: LLMRequest,
  callbacks: StreamCallbacks,
  policyContext: ExecutionPolicyContext,
  signal?: AbortSignal,
): Promise<void> {
  const policyDecision = evaluateExecutionPolicy(policyContext.privacyMode, provider)
  if (!policyDecision.allowed) {
    throw new Error(policyDecision.reason)
  }

  if (policyContext.privacyMode && provider === 'ollama') {
    const origin = getPrivateOllamaOrigin(config.baseUrl)
    await requireOllamaCloudDisabled(origin, signal)
    config = { ...config, baseUrl: origin }
  }

  const requestConfig = buildProviderRequest(provider, config, request)
  const parser = getChunkParser(provider)
  return executeSSEStream(requestConfig, parser, callbacks, provider, signal, policyContext.privacyMode)
}
