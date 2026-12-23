import { useEffect, useMemo, useRef, useState } from 'react'
import { PROVIDER_DEFAULT_URLS } from '../../config/providers'
import {
  isHttpPageOrigin,
  isSameOriginHostBaseUrl,
  resolvePrivateOllamaBaseUrl,
  type OllamaCloudStatusResult,
} from '../../services/streaming/ollamaPrivacy'
import { useSettingsStore } from '../../store/useSettingsStore'
import {
  HOST_MODELS,
  checkHostStatus,
  deleteHostModel,
  hostBaseUrl,
  listHostModels,
  matchesModelTag,
  normalizeOllamaModelName,
  pullHostModel,
  type HostInstalledModel,
  type HostPullProgress,
} from './hostClient'

export interface HostModelsProps {
  privacyMode: boolean
  activeBaseUrl?: string
  activeModel?: string
  onSelect: (baseUrl: string, model: string) => void
}

type TargetChoice = 'host' | 'direct' | 'custom'

function formatBytes(bytes?: number): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return null
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

function normalizeUrlForComparison(url?: string): string {
  return (url ?? '').trim().replace(/\/+$/, '')
}

function isPrivateTarget(url: string): boolean {
  try {
    resolvePrivateOllamaBaseUrl(url)
    return true
  } catch {
    return false
  }
}

export function HostModels({
  privacyMode,
  activeBaseUrl,
  activeModel,
  onSelect,
}: HostModelsProps) {
  const {
    dismissedHostSuggestions,
    setOllamaInstalledModels,
    dismissHostSuggestion,
    restoreHostSuggestions,
    addCustomHostModel,
    removeCustomHostModel,
  } = useSettingsStore()

  const hostUrl = hostBaseUrl()
  const directUrl = PROVIDER_DEFAULT_URLS.ollama

  const customActiveUrl = useMemo(() => {
    const trimmed = normalizeUrlForComparison(activeBaseUrl)
    if (!trimmed) return null
    if (isSameOriginHostBaseUrl(trimmed) || trimmed === normalizeUrlForComparison(directUrl)) {
      return null
    }
    if (privacyMode && !isPrivateTarget(trimmed)) {
      return null
    }
    return trimmed
  }, [activeBaseUrl, directUrl, privacyMode])

  const [targetChoice, setTargetChoice] = useState<TargetChoice>(() =>
    isHttpPageOrigin() ? 'host' : 'direct',
  )
  const [installed, setInstalled] = useState<HostInstalledModel[] | null>(null)
  const [cloudStatus, setCloudStatus] = useState<OllamaCloudStatusResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [busyAction, setBusyAction] = useState<'refresh' | 'pull' | 'delete' | null>(null)
  const [pullInput, setPullInput] = useState('')
  const [pullInputError, setPullInputError] = useState<string | null>(null)
  const [pullingModel, setPullingModel] = useState<string | null>(null)
  const [pullProgress, setPullProgress] = useState<HostPullProgress | null>(null)
  const [confirmDeleteModel, setConfirmDeleteModel] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  const controller = useRef<AbortController | null>(null)
  const activeRequestTargetRef = useRef<string | null>(null)
  const privacyModeRef = useRef(privacyMode)
  privacyModeRef.current = privacyMode

  const effectiveChoice: TargetChoice =
    targetChoice === 'custom' && !customActiveUrl
      ? isHttpPageOrigin()
        ? 'host'
        : 'direct'
      : targetChoice

  const targetUrl =
    effectiveChoice === 'host'
      ? hostUrl
      : effectiveChoice === 'direct'
        ? directUrl
        : (customActiveUrl ?? (isHttpPageOrigin() ? hostUrl : directUrl))

  const prevTargetUrlRef = useRef(targetUrl)

  function abortActiveRequest(nextStatus: string | null = null) {
    if (controller.current) {
      controller.current.abort()
      controller.current = null
    }
    activeRequestTargetRef.current = null
    setBusy(false)
    setBusyAction(null)
    setPullingModel(null)
    setPullProgress(null)
    setStatus(nextStatus)
  }

  useEffect(() => {
    if (!privacyMode) return
    if (
      controller.current &&
      (!activeRequestTargetRef.current || !isPrivateTarget(activeRequestTargetRef.current))
    ) {
      abortActiveRequest(null)
    }
  }, [privacyMode])

  useEffect(() => {
    if (prevTargetUrlRef.current === targetUrl) return
    prevTargetUrlRef.current = targetUrl
    setInstalled(null)
    setCloudStatus(null)
    setConfirmDeleteModel(null)
    if (controller.current && activeRequestTargetRef.current !== targetUrl) {
      abortActiveRequest(null)
    }
  }, [targetUrl])

  useEffect(() => () => {
    controller.current?.abort()
    controller.current = null
    activeRequestTargetRef.current = null
  }, [])

  function handleTargetChange(nextChoice: TargetChoice) {
    if (controller.current || busy || nextChoice === effectiveChoice) return
    setTargetChoice(nextChoice)
    setInstalled(null)
    setCloudStatus(null)
    setConfirmDeleteModel(null)
    setPullProgress(null)
    setPullingModel(null)
    setStatus(null)
  }

  async function run(
    actionKind: 'refresh' | 'pull' | 'delete',
    requestTargetUrl: string,
    action: (signal: AbortSignal, resolvedTargetUrl: string) => Promise<void>,
  ) {
    if (controller.current) return
    const next = new AbortController()
    controller.current = next
    activeRequestTargetRef.current = requestTargetUrl
    setBusy(true)
    setBusyAction(actionKind)
    setStatus(null)
    try {
      await action(next.signal, requestTargetUrl)
    } catch (error) {
      if (!next.signal.aborted) {
        setStatus(error instanceof Error ? error.message : 'Host request failed.')
      }
    } finally {
      next.abort()
      if (controller.current === next) {
        controller.current = null
        activeRequestTargetRef.current = null
        setBusy(false)
        setBusyAction(null)
        setPullingModel(null)
        setPullProgress(null)
      }
    }
  }

  async function refreshModelsAndStatus(
    signal: AbortSignal,
    requestTargetUrl: string,
  ): Promise<HostInstalledModel[]> {
    const currentPrivacyMode = privacyModeRef.current
    if (signal.aborted || (currentPrivacyMode && !isPrivateTarget(requestTargetUrl))) {
      return []
    }
    const [models, nextCloudStatus] = await Promise.all([
      listHostModels(currentPrivacyMode, requestTargetUrl, signal),
      checkHostStatus(currentPrivacyMode, requestTargetUrl, signal),
    ])
    if (signal.aborted || (privacyModeRef.current && !isPrivateTarget(requestTargetUrl))) {
      return models
    }
    setInstalled(models)
    setCloudStatus(nextCloudStatus)
    setOllamaInstalledModels(models.map((item) => item.name))
    return models
  }

  function handleRefresh() {
    if (controller.current) return
    setConfirmDeleteModel(null)
    void run('refresh', targetUrl, async (signal, requestTargetUrl) => {
      const models = await refreshModelsAndStatus(signal, requestTargetUrl)
      if (signal.aborted) return
      setStatus(
        models.length === 0
          ? 'Model list updated. No models installed yet.'
          : `Model list updated (${models.length} installed).`,
      )
    })
  }

  function startPull(rawTag: string, clearCustomInput = false) {
    if (controller.current) return
    let normalized: string
    try {
      normalized = normalizeOllamaModelName(rawTag)
      setPullInputError(null)
    } catch (error) {
      setPullInputError(error instanceof Error ? error.message : 'Invalid Ollama model name.')
      return
    }

    setConfirmDeleteModel(null)
    setPullingModel(normalized)
    setPullProgress({ status: 'Starting download', label: 'Starting download' })

    void run('pull', targetUrl, async (signal, requestTargetUrl) => {
      await pullHostModel(
        normalized,
        privacyModeRef.current,
        (progress) => {
          if (!signal.aborted) {
            setPullProgress(progress)
            setStatus(progress.label)
          }
        },
        requestTargetUrl,
        signal,
      )
      if (signal.aborted || (privacyModeRef.current && !isPrivateTarget(requestTargetUrl))) {
        return
      }

      if (!HOST_MODELS.some((model) => matchesModelTag(normalized, model.id))) {
        addCustomHostModel(normalized)
      }
      if (clearCustomInput) {
        setPullInput('')
      }

      await refreshModelsAndStatus(signal, requestTargetUrl)
      if (signal.aborted) return
      setStatus(`Download complete: ${normalized}.`)
    })
  }

  function handleCustomPullSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (controller.current || busy) return
    startPull(pullInput, true)
  }

  const normalizedActiveUrl =
    activeBaseUrl === undefined
      ? undefined
      : normalizeUrlForComparison(activeBaseUrl || directUrl)

  function handleConfirmDelete(modelName: string) {
    if (controller.current) return
    setConfirmDeleteModel(null)
    void run('delete', targetUrl, async (signal, requestTargetUrl) => {
      await deleteHostModel(modelName, privacyModeRef.current, requestTargetUrl, signal)
      if (signal.aborted) return

      for (const customTag of useSettingsStore.getState().customHostModels) {
        if (matchesModelTag(modelName, customTag)) {
          removeCustomHostModel(customTag)
        }
      }

      if (privacyModeRef.current && !isPrivateTarget(requestTargetUrl)) {
        return
      }

      const remaining = await refreshModelsAndStatus(signal, requestTargetUrl)
      if (signal.aborted) return

      const deletedWasActive =
        Boolean(activeModel) &&
        matchesModelTag(modelName, activeModel!) &&
        (normalizedActiveUrl === undefined ||
          normalizedActiveUrl === normalizeUrlForComparison(requestTargetUrl))

      if (deletedWasActive) {
        if (remaining.length > 0) {
          onSelect(requestTargetUrl, remaining[0].name)
          setStatus(`Deleted ${modelName}. Switched active model to ${remaining[0].name}.`)
        } else {
          setStatus(`Deleted ${modelName}. No installed models remain.`)
        }
      } else {
        setStatus(`Deleted ${modelName}.`)
      }
    })
  }

  function handleCancel() {
    if (!controller.current) return
    const wasPull = busyAction === 'pull'
    abortActiveRequest(wasPull ? 'Download canceled.' : 'Request canceled.')
  }

  const visibleSuggestions = HOST_MODELS.filter(
    (model) => !dismissedHostSuggestions.includes(model.id),
  )

  const normalizedTargetUrl = normalizeUrlForComparison(targetUrl)

  const progressBytesText =
    pullProgress?.completed !== undefined && pullProgress?.total !== undefined
      ? `${formatBytes(pullProgress.completed) ?? '0 B'} / ${formatBytes(pullProgress.total) ?? ''}`
      : null

  return (
    <section
      className="min-w-0 space-y-3 rounded-xl theme-panel-muted p-3"
      aria-label="OmniBox AI Host models"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-sm font-semibold theme-text-strong">
            Ollama &amp; OmniBox Host Models
          </h3>
          <p className="text-xs theme-text-muted">
            Inspect, pull, select, or delete Ollama models on the selected local server.
          </p>
        </div>

        <button
          type="button"
          className="button-secondary min-w-0 px-3 py-1.5 text-xs disabled:opacity-50"
          disabled={busy}
          onClick={handleRefresh}
        >
          Refresh installed models
        </button>
      </div>

      {/* Endpoint selector & OLLAMA_NO_CLOUD status badge */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="group" aria-label="Ollama model manager target">
          <button
            type="button"
            disabled={busy}
            aria-pressed={effectiveChoice === 'host'}
            onClick={() => handleTargetChange('host')}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 ${
              effectiveChoice === 'host'
                ? 'button-primary'
                : 'glass-input theme-text-muted'
            }`}
          >
            OmniBox Host (/omnibox-host)
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={effectiveChoice === 'direct'}
            onClick={() => handleTargetChange('direct')}
            className={`rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 ${
              effectiveChoice === 'direct'
                ? 'button-primary'
                : 'glass-input theme-text-muted'
            }`}
          >
            Direct Ollama (localhost:11434)
          </button>
          {customActiveUrl && (
            <button
              type="button"
              disabled={busy}
              aria-pressed={effectiveChoice === 'custom'}
              onClick={() => handleTargetChange('custom')}
              className={`max-w-full truncate rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 ${
                effectiveChoice === 'custom'
                  ? 'button-primary'
                  : 'glass-input theme-text-muted'
              }`}
              title={customActiveUrl}
            >
              Active URL
            </button>
          )}
        </div>

        {cloudStatus && (
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
              cloudStatus.cloudDisabled === true
                ? 'theme-chip-success'
                : 'theme-chip-warning'
            }`}
          >
            {cloudStatus.cloudDisabled === true
              ? 'Local-only verified (OLLAMA_NO_CLOUD=1)'
              : cloudStatus.cloudDisabled === false
                ? 'Cloud routing enabled — set OLLAMA_NO_CLOUD=1'
                : 'Cloud status unverified (/api/status unavailable)'}
          </span>
        )}
      </div>

      {privacyMode && (
        <p className="rounded-lg border border-[color:var(--app-border)] bg-[color:var(--app-canvas)] px-2.5 py-2 text-[11px] leading-relaxed theme-text-muted">
          Privacy Hard-Drop Mode keeps inference strictly local (verifying{' '}
          <code className="font-mono">OLLAMA_NO_CLOUD=1</code> before sending prompts). Pulling a
          new model downloads public model weights from Ollama&apos;s registry on the Host server.
        </p>
      )}

      {/* Installed Models */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider theme-text-faint">
            Installed Models
          </h4>
          {installed !== null && (
            <span className="text-[11px] theme-text-faint">{installed.length} found</span>
          )}
        </div>

        {installed === null ? (
          <p className="text-xs theme-text-faint">
            Click &ldquo;Refresh installed models&rdquo; to inspect models on this endpoint.
          </p>
        ) : installed.length === 0 ? (
          <p className="text-xs theme-text-faint">No models installed yet on this endpoint.</p>
        ) : (
          <ul className="space-y-1.5">
            {installed.map((model) => {
              const sizeText = formatBytes(model.size)
              const metadataParts = [
                sizeText,
                model.parameterSize,
                model.quantizationLevel,
              ].filter(Boolean)

              const isActive =
                Boolean(activeModel) &&
                matchesModelTag(model.name, activeModel!) &&
                (normalizedActiveUrl === undefined || normalizedActiveUrl === normalizedTargetUrl)

              const isConfirmingDelete = confirmDeleteModel === model.name

              return (
                <li
                  key={model.name}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--app-border)] bg-[color:var(--app-canvas)] px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="truncate font-mono font-medium theme-text-strong">
                        {model.name}
                      </span>
                      {isActive && (
                        <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold theme-chip-success">
                          Active
                        </span>
                      )}
                    </div>
                    {metadataParts.length > 0 && (
                      <p className="text-[11px] theme-text-faint">{metadataParts.join(' · ')}</p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          className="button-danger px-2.5 py-1 text-xs disabled:opacity-50"
                          onClick={() => handleConfirmDelete(model.name)}
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          className="glass-input rounded-lg px-2.5 py-1 text-xs disabled:opacity-50"
                          onClick={() => setConfirmDeleteModel(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          className="glass-input rounded-lg px-2.5 py-1 text-xs disabled:opacity-50"
                          onClick={() => {
                            onSelect(targetUrl, model.name)
                            setStatus(`${model.name} selected for Ollama.`)
                          }}
                        >
                          Select
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Delete ${model.name}`}
                          className="button-danger px-2.5 py-1 text-xs disabled:opacity-50"
                          onClick={() => setConfirmDeleteModel(model.name)}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Pull Any Model */}
      <div className="space-y-2 border-t border-[color:var(--app-border)] pt-3">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider theme-text-faint">
          Pull Any Model
        </h4>
        <form onSubmit={handleCustomPullSubmit} className="flex min-w-0 flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={pullInput}
            onChange={(event) => {
              setPullInput(event.target.value)
              if (pullInputError) setPullInputError(null)
            }}
            placeholder="e.g. llama3.2:3b, qwen2.5-coder:7b"
            aria-label="Ollama model tag to pull"
            disabled={busy}
            className="glass-input min-w-0 w-full flex-1 rounded-lg px-3 py-2 text-xs font-mono disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={busy}
            className="button-primary shrink-0 px-3 py-2 text-xs disabled:opacity-50"
          >
            Pull model
          </button>
        </form>
        {pullInputError && (
          <p role="alert" className="text-xs theme-danger-text">
            {pullInputError}
          </p>
        )}

        {busy && busyAction === 'pull' && (
          <div className="space-y-1.5 rounded-lg border border-[color:var(--app-border)] bg-[color:var(--app-canvas)] p-2.5">
            <div className="flex min-w-0 items-center justify-between gap-2 text-[11px] theme-text-muted">
              <span className="truncate font-mono">
                {pullingModel ? `Pulling ${pullingModel}` : 'Pulling model'}
              </span>
              {progressBytesText && <span className="shrink-0 font-mono">{progressBytesText}</span>}
            </div>
            <div
              role="progressbar"
              aria-label="Model download progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pullProgress?.percent ?? 0}
              className="h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--app-surface-muted)]"
            >
              <div
                className="h-full rounded-full bg-[color:var(--app-accent)] transition-all duration-150"
                style={{ width: `${pullProgress?.percent ?? 15}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Suggested Models */}
      <div className="space-y-2 border-t border-[color:var(--app-border)] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider theme-text-faint">
            Suggested Models
          </h4>
          {dismissedHostSuggestions.length > 0 && (
            <button
              type="button"
              disabled={busy}
              className="text-[11px] font-medium theme-accent-text hover:underline disabled:opacity-50"
              onClick={restoreHostSuggestions}
            >
              Restore defaults
            </button>
          )}
        </div>

        {visibleSuggestions.length === 0 ? (
          <p className="text-xs theme-text-faint">
            All suggested models are hidden. Click &ldquo;Restore defaults&rdquo; to show them
            again.
          </p>
        ) : (
          <div className="space-y-2">
            {visibleSuggestions.map((model) => {
              const matchedInstalled = installed?.find((item) =>
                matchesModelTag(item.name, model.id),
              )
              const isInstalled = Boolean(matchedInstalled)

              return (
                <div
                  key={model.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs theme-text-muted"
                >
                  <span className="min-w-0 flex-1">
                    <span className="font-medium theme-text-strong">{model.label}</span>{' '}
                    <span className="font-mono text-[11px] theme-text-faint">({model.id})</span>
                    {' · '}
                    {model.equivalent}
                    {isInstalled ? ' · Installed' : ''}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isInstalled ? (
                      <button
                        type="button"
                        className="glass-input rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-50"
                        disabled={busy}
                        onClick={() => {
                          onSelect(targetUrl, matchedInstalled?.name ?? model.id)
                          setStatus(`${model.label} selected for Ollama.`)
                        }}
                      >
                        Select
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="glass-input rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-50"
                        disabled={busy}
                        onClick={() => startPull(model.id)}
                      >
                        Download
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`Hide ${model.label}`}
                      className="glass-input rounded-lg px-2.5 py-1.5 text-xs theme-text-faint disabled:opacity-50"
                      disabled={busy}
                      onClick={() => dismissHostSuggestion(model.id)}
                    >
                      Hide
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {busy && (
        <div>
          <button
            type="button"
            className="glass-input rounded-lg px-3 py-1.5 text-xs"
            onClick={handleCancel}
          >
            Cancel
          </button>
        </div>
      )}

      {status && (
        <p role="status" className="text-xs theme-text-muted">
          {status}
        </p>
      )}
    </section>
  )
}
