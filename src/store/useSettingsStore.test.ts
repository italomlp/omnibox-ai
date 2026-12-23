import { beforeEach, describe, expect, it } from 'vitest'
import { useSettingsStore } from './useSettingsStore'

beforeEach(() => {
  useSettingsStore.persist.setOptions({
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  })
  useSettingsStore.setState({
    privacyMode: true,
    allowCloudFallback: false,
    ollamaInstalledModels: [],
    dismissedHostSuggestions: [],
    customHostModels: [],
  })
})

describe('privacy and host settings store', () => {
  it('enables privacy on migration and retains existing configuration', async () => {
    const migrate = useSettingsStore.persist.getOptions().migrate!
    const result = await migrate({ privacyMode: false, allowCloudFallback: true, selectedModels: { ollama: 'custom' } }, 0)
    expect(result).toMatchObject({ privacyMode: true, allowCloudFallback: false, selectedModels: { ollama: 'custom' } })
  })

  it('allows the user to turn privacy off after migration', () => {
    useSettingsStore.persist.setOptions({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } })
    useSettingsStore.getState().setPrivacyMode(false)
    expect(useSettingsStore.getState().privacyMode).toBe(false)
    useSettingsStore.getState().setPrivacyMode(true)
  })

  it('manages installed Ollama models, dismissed suggestions, and custom host models', () => {
    const store = useSettingsStore.getState()
    store.setOllamaInstalledModels(['gemma3:1b', ' gemma3:1b ', 'qwen3:4b-instruct', ''])
    expect(useSettingsStore.getState().ollamaInstalledModels).toEqual(['gemma3:1b', 'qwen3:4b-instruct'])

    store.dismissHostSuggestion('gemma3:1b')
    store.dismissHostSuggestion('gemma3:1b')
    expect(useSettingsStore.getState().dismissedHostSuggestions).toEqual(['gemma3:1b'])
    store.restoreHostSuggestions()
    expect(useSettingsStore.getState().dismissedHostSuggestions).toEqual([])

    store.addCustomHostModel('llama3.2:3b')
    store.addCustomHostModel('llama3.2:3b')
    store.addCustomHostModel('qwen2.5-coder:7b')
    expect(useSettingsStore.getState().customHostModels).toEqual(['llama3.2:3b', 'qwen2.5-coder:7b'])
    store.removeCustomHostModel('llama3.2:3b')
    expect(useSettingsStore.getState().customHostModels).toEqual(['qwen2.5-coder:7b'])
  })

  it('rehydrates legacy v1 snapshots without clobbering existing settings and normalizes new arrays', () => {
    const merge = useSettingsStore.persist.getOptions().merge!
    const current = useSettingsStore.getState()

    const mergedLegacy = merge(
      {
        privacyMode: false,
        allowCloudFallback: true,
        selectedModels: { ...current.selectedModels, ollama: 'llama3.3' },
      },
      current,
    )
    expect(mergedLegacy.privacyMode).toBe(false)
    expect(mergedLegacy.allowCloudFallback).toBe(true)
    expect(mergedLegacy.selectedModels.ollama).toBe('llama3.3')
    expect(mergedLegacy.ollamaInstalledModels).toEqual([])
    expect(mergedLegacy.dismissedHostSuggestions).toEqual([])
    expect(mergedLegacy.customHostModels).toEqual([])

    const mergedInvalid = merge(
      {
        ollamaInstalledModels: ['gemma3:1b', 42 as unknown as string, 'gemma3:1b', '  '],
        dismissedHostSuggestions: 'not-an-array' as unknown as string[],
        customHostModels: ['llama3.2:3b'],
      },
      current,
    )
    expect(mergedInvalid.ollamaInstalledModels).toEqual(['gemma3:1b'])
    expect(mergedInvalid.dismissedHostSuggestions).toEqual([])
    expect(mergedInvalid.customHostModels).toEqual(['llama3.2:3b'])

    const mergedCorrupt = merge(
      ['corrupt-array'] as unknown as Partial<typeof current>,
      current,
    )
    expect(mergedCorrupt.privacyMode).toBe(true)
    expect(mergedCorrupt.allowCloudFallback).toBe(false)

    const mergedBadPrivacy = merge(
      { privacyMode: 'false' as unknown as boolean, allowCloudFallback: true },
      current,
    )
    expect(mergedBadPrivacy.privacyMode).toBe(true)
    expect(mergedBadPrivacy.allowCloudFallback).toBe(false)
  })
})
