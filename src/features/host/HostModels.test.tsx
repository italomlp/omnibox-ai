import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HostModels } from './HostModels'
import { HOST_MODELS, hostBaseUrl } from './hostClient'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Host models', () => {
  it('shows the privacy restriction and makes no automatic requests', () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    render(<HostModels privacyMode onSelect={() => {}} />)
    expect(screen.getByText(/Disable privacy mode to manage Host models/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /check installed models/i })).toBeDisabled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('checks installed models, displays installed status, and selects an installed model', async () => {
    const onSelect = vi.fn()
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ models: [{ name: HOST_MODELS[0].id }] }), { status: 200 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode={false} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('button', { name: /check installed models/i }))

    expect(await screen.findByText(/Gemma 3 1B · WebLLM Gemma 3 1B · Installed/i)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Model list updated.')

    const selectButtons = screen.getAllByRole('button', { name: /^Select$/ })
    expect(selectButtons[0]).toBeEnabled()
    expect(selectButtons[1]).toBeDisabled()

    fireEvent.click(selectButtons[0])
    expect(onSelect).toHaveBeenCalledWith(hostBaseUrl(), HOST_MODELS[0].id)
    expect(screen.getByRole('status')).toHaveTextContent(`${HOST_MODELS[0].label} selected for Ollama.`)
  })

  it('streams download progress and refreshes installed models on completion', async () => {
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
        controller.enqueue(encoder.encode('{"status":"downloading","completed":5,"total":10}\n'))
      },
    })

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(stream, { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ models: [{ name: HOST_MODELS[1].id }] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode={false} onSelect={() => {}} />)
    const downloadButtons = screen.getAllByRole('button', { name: /^Download$/ })
    fireEvent.click(downloadButtons[1])

    expect(await screen.findByRole('status')).toHaveTextContent('downloading (50%)')
    expect(screen.getByRole('button', { name: /^Cancel$/ })).toBeInTheDocument()

    streamController!.enqueue(encoder.encode('{"status":"success"}\n'))
    streamController!.close()

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Download complete.')
    })
    expect(screen.getByText(/Qwen 3 4B Instruct · WebLLM Qwen 3 4B · Installed/i)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('displays an error message when listing or downloading fails', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('Server error', { status: 502 }))
      .mockResolvedValueOnce(new Response('<!doctype html><html></html>', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode={false} onSelect={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /check installed models/i }))
    expect(await screen.findByRole('status')).toHaveTextContent('Host unavailable (502).')

    fireEvent.click(screen.getAllByRole('button', { name: /^Download$/ })[0])
    expect(await screen.findByRole('status')).toHaveTextContent('OmniBox AI Host is unavailable on this origin.')
  })

  it('aborts an in-flight download on Cancel and shows Download canceled.', async () => {
    let capturedSignal: AbortSignal | undefined
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"status":"downloading","completed":1,"total":4}\n'))
      },
    })

    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined
      return Promise.resolve(new Response(stream, { status: 200 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<HostModels privacyMode={false} onSelect={() => {}} />)
    fireEvent.click(screen.getAllByRole('button', { name: /^Download$/ })[0])

    expect(await screen.findByRole('status')).toHaveTextContent('downloading (25%)')
    expect(capturedSignal?.aborted).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }))

    expect(capturedSignal?.aborted).toBe(true)
    expect(screen.getByRole('status')).toHaveTextContent('Download canceled.')
    expect(screen.queryByRole('button', { name: /^Cancel$/ })).not.toBeInTheDocument()
  })

  it('aborts an active download and clears progress status when privacy mode turns on', async () => {
    let capturedSignal: AbortSignal | undefined
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"status":"downloading","completed":3,"total":10}\n'))
      },
    })

    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined
      return Promise.resolve(new Response(stream, { status: 200 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    const { rerender } = render(<HostModels privacyMode={false} onSelect={() => {}} />)
    fireEvent.click(screen.getAllByRole('button', { name: /^Download$/ })[0])

    expect(await screen.findByRole('status')).toHaveTextContent('downloading (30%)')
    expect(capturedSignal?.aborted).toBe(false)

    rerender(<HostModels privacyMode onSelect={() => {}} />)

    await waitFor(() => {
      expect(capturedSignal?.aborted).toBe(true)
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: /^Cancel$/ })).not.toBeInTheDocument()
  })
})
