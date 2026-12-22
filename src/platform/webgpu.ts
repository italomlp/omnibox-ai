/** A WebGPU API can exist even when no usable adapter is available. */
export async function detectWebGpu(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.gpu) return false
  try {
    return Boolean(await navigator.gpu.requestAdapter())
  } catch {
    return false
  }
}
