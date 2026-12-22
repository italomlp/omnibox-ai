import { useEffect, useRef, useState } from 'react'
import { HOST_MODELS, hostBaseUrl, listHostModels, pullHostModel } from './hostClient'

export function HostModels({ privacyMode, onSelect }: { privacyMode: boolean; onSelect: (baseUrl: string, model: string) => void }) {
  const [installed, setInstalled] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!privacyMode) return
    if (controller.current) {
      controller.current.abort()
      controller.current = null
      setBusy(false)
    }
    setStatus(null)
  }, [privacyMode])

  useEffect(() => () => {
    controller.current?.abort()
  }, [])

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    const next = new AbortController()
    controller.current = next
    setBusy(true)
    setStatus(null)
    try {
      await action(next.signal)
    } catch (error) {
      if (!next.signal.aborted) setStatus(error instanceof Error ? error.message : 'Host request failed.')
    } finally {
      if (controller.current === next) { controller.current = null; setBusy(false) }
    }
  }

  return <section className="space-y-3 rounded-xl theme-panel-muted p-3" aria-label="OmniBox AI Host models">
    <h3 className="text-sm font-semibold theme-text-strong">OmniBox AI Host models</h3>
    <p className="text-xs theme-text-muted">Use the optional Docker Host on this origin. These models are separate downloads from WebLLM and use the server hardware.</p>
    {privacyMode && <p className="text-xs theme-text-muted">Disable privacy mode to manage Host models or send inputs to the Host.</p>}
    <button type="button" className="glass-input rounded-lg px-3 py-2 text-xs disabled:opacity-50" disabled={privacyMode || busy} onClick={() => void run(async (signal) => {
      const models = await listHostModels(privacyMode, signal)
      if (signal.aborted) return
      setInstalled(models)
      setStatus('Model list updated.')
    })}>Check installed models</button>
    <div className="space-y-2">
      {HOST_MODELS.map((model) => <div key={model.id} className="flex flex-wrap items-center gap-2 text-xs theme-text-muted">
        <span className="flex-1 min-w-40">{model.label} · {model.equivalent}{installed?.includes(model.id) ? ' · Installed' : ''}</span>
        <button type="button" className="glass-input rounded-lg px-3 py-2 disabled:opacity-50" disabled={privacyMode || busy} onClick={() => void run(async (signal) => {
          await pullHostModel(model.id, privacyMode, (progress) => {
            if (!signal.aborted) setStatus(progress)
          }, signal)
          if (signal.aborted) return
          const models = await listHostModels(privacyMode, signal)
          if (signal.aborted) return
          setInstalled(models)
          setStatus('Download complete.')
        })}>Download</button>
        <button type="button" className="glass-input rounded-lg px-3 py-2 disabled:opacity-50" disabled={privacyMode || busy || !installed?.includes(model.id)} onClick={() => { onSelect(hostBaseUrl(), model.id); setStatus(`${model.label} selected for Ollama.`) }}>Select</button>
      </div>)}
    </div>
    {busy && <button type="button" className="glass-input rounded-lg px-3 py-2 text-xs" onClick={() => {
      if (!controller.current) return
      controller.current.abort()
      controller.current = null
      setBusy(false)
      setStatus('Download canceled.')
    }}>Cancel</button>}
    {status && <p role="status" className="text-xs theme-text-muted">{status}</p>}
  </section>
}
