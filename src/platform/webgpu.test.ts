import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectWebGpu } from './webgpu'

afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'gpu') })

describe('WebGPU availability', () => {
  it('requires a usable adapter, not only the navigator.gpu API', async () => {
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: vi.fn().mockResolvedValue(null) } })
    expect(await detectWebGpu()).toBe(false)
  })
  it('accepts an available adapter and handles a rejected request', async () => {
    const requestAdapter = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Unavailable'))
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter } })
    expect(await detectWebGpu()).toBe(true)
    expect(await detectWebGpu()).toBe(false)
  })
})
