// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '../store/useSettingsStore'

const mocks = vi.hoisted(() => ({
  isWebLLMSupported: vi.fn(),
  loadModel: vi.fn(),
  generate: vi.fn(),
  stream: vi.fn(),
  markRunning: vi.fn(),
  updateExecution: vi.fn(),
  complete: vi.fn(),
  cancel: vi.fn(),
  fail: vi.fn(),
}))
vi.mock('./useWebLLM', () => ({
  useWebLLM: () => ({
    isSupported: mocks.isWebLLMSupported(),
    loadModel: mocks.loadModel,
    generate: mocks.generate,
  }),
}))
vi.mock('../services/streaming', () => ({ streamLLM: mocks.stream }))
vi.mock('../services/execution', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/execution')>(),
  createRunRecord: async () => mocks,
}))

import { useInference } from './useInference'

beforeEach(() => {
  vi.resetAllMocks()
  useSettingsStore.persist.setOptions({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } })
  useSettingsStore.setState({ privacyMode: false, allowLocalModelEscalation: true, allowCloudFallback: false })
})

describe('structured inference fallback', () => {
  it('reports the Ollama validation error when WebGPU is unavailable', async () => {
    mocks.stream.mockImplementation(async (_provider, _config, _request, callbacks) => callbacks.onComplete('invalid structured output'))
    const { result } = renderHook(() => useInference())
    act(() => result.current.setActiveProvider('ollama'))
    await act(async () => {
      await result.current.runInference({ task: 'gap-analysis', input: { resumeText: 'React developer', jobDescription: 'React and Python' }, onComplete: vi.fn() })
    })
    expect(mocks.stream).toHaveBeenCalledTimes(2)
    expect(mocks.loadModel).not.toHaveBeenCalled()
    expect(result.current.errorMsg).toContain('valid JSON object')
    expect(result.current.errorMsg).not.toContain('WebGPU')
  })
})

describe('privacy mode changes during inference', () => {
  function pause() {
    let resolve!: () => void
    const promise = new Promise<void>((unpause) => { resolve = unpause })
    return { promise, resolve }
  }

  function legacyRequest() {
    return { systemPrompt: '', userPrompt: 'Synthetic prompt', onChunk: vi.fn(), onComplete: vi.fn() }
  }

  it.each([
    { provider: 'openai', baseUrl: 'https://api.openai.com/v1' },
    { provider: 'ollama', baseUrl: 'http://localhost:8080/omnibox-host' },
  ] as const)('cancels $provider at $baseUrl and ignores callbacks after cancellation', async ({ provider, baseUrl }) => {
    useSettingsStore.getState().setBaseUrl(provider, baseUrl)
    const { result } = renderHook(() => useInference())
    act(() => result.current.setActiveProvider(provider))
    const request = legacyRequest()
    const started = pause()
    const finish = pause()
    mocks.stream.mockImplementation(async (_provider, _config, _request, callbacks) => {
      callbacks.onChunk('before')
      started.resolve()
      await finish.promise
      callbacks.onChunk('after')
      callbacks.onComplete('after')
    })
    let run!: Promise<void>
    await act(async () => {
      run = result.current.runInference(request)
      await started.promise
    })
    const [calledProvider, config, , , , signal] = mocks.stream.mock.calls[0]
    expect(calledProvider).toBe(provider)
    expect(config.baseUrl).toBe(baseUrl)
    let abortedAtToggle = false
    act(() => {
      useSettingsStore.getState().setPrivacyMode(true)
      abortedAtToggle = signal.aborted
    })
    await act(async () => {
      finish.resolve()
      await run
    })
    expect(abortedAtToggle).toBe(true)
    expect(request.onChunk.mock.calls).toEqual([['before']])
    expect(request.onComplete).not.toHaveBeenCalled()
    expect(mocks.cancel).toHaveBeenCalledOnce()
    expect(mocks.complete).not.toHaveBeenCalled()
    expect(result.current.isProcessing).toBe(false)
  })

  it('cancels before dispatch even when privacy mode is turned off again', async () => {
    const { result } = renderHook(() => useInference())
    act(() => result.current.setActiveProvider('openai'))
    const readyToDispatch = pause()
    mocks.markRunning.mockReturnValueOnce(readyToDispatch.promise)
    const request = legacyRequest()
    let run!: Promise<void>
    await act(async () => { run = result.current.runInference(request) })
    expect(mocks.markRunning).toHaveBeenCalledOnce()
    await act(async () => {
      useSettingsStore.getState().setPrivacyMode(true)
      useSettingsStore.getState().setPrivacyMode(false)
      readyToDispatch.resolve()
      await run
    })
    expect(mocks.stream).not.toHaveBeenCalled()
    expect(request.onComplete).not.toHaveBeenCalled()
    expect(mocks.cancel).toHaveBeenCalledOnce()
  })

  it('cancels a structured WebGPU run before its cloud fallback dispatches', async () => {
    useSettingsStore.getState().setApiKey('openai', 'test-key')
    useSettingsStore.getState().setAllowCloudFallback(true)
    const readyToDispatch = pause()
    const fallbackSelected = pause()
    mocks.updateExecution.mockImplementation(async ({ providerId }) => {
      if (providerId === 'openai') {
        fallbackSelected.resolve()
        await readyToDispatch.promise
      }
    })
    const { result } = renderHook(() => useInference())
    const onComplete = vi.fn()
    let run!: Promise<void>
    await act(async () => {
      run = result.current.runInference({
        task: 'gap-analysis',
        input: { resumeText: 'React developer', jobDescription: 'React and Python' },
        onComplete,
      })
      await fallbackSelected.promise
    })
    await act(async () => {
      useSettingsStore.getState().setPrivacyMode(true)
      useSettingsStore.getState().setPrivacyMode(false)
      readyToDispatch.resolve()
      await run
    })
    expect(mocks.stream).not.toHaveBeenCalled()
    expect(onComplete).not.toHaveBeenCalled()
    expect(mocks.cancel).toHaveBeenCalledOnce()
  })

  it('lets a structured WebGPU run finish locally when privacy mode is enabled', async () => {
    mocks.isWebLLMSupported.mockReturnValue(true)
    mocks.loadModel.mockResolvedValue({})
    const started = pause()
    const finish = pause()
    const response = JSON.stringify({ version: 1, task: 'grammar', text: 'I have an apple.' })
    mocks.generate.mockImplementation(async () => {
      started.resolve()
      await finish.promise
      return response
    })
    const { result } = renderHook(() => useInference())
    const onComplete = vi.fn()
    let run!: Promise<void>
    await act(async () => {
      run = result.current.runInference({ task: 'grammar', input: { text: 'i have a apple' }, onComplete })
      await started.promise
    })
    await act(async () => {
      useSettingsStore.getState().setPrivacyMode(true)
      finish.resolve()
      await run
    })
    expect(onComplete).toHaveBeenCalledWith(response)
    expect(mocks.cancel).not.toHaveBeenCalled()
    expect(mocks.stream).not.toHaveBeenCalled()
  })
})
