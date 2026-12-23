import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ProviderId } from '../config/providers'
import { PROVIDER_DEFAULT_URLS, PROVIDER_DEFAULT_MODELS } from '../config/providers'

export type LocalQualityPolicy = 'fast' | 'balanced' | 'quality' | 'auto'

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

export interface SettingsState {
  apiKeys: Record<ProviderId, string>;
  baseUrls: Record<ProviderId, string>;
  selectedModels: Record<ProviderId, string>;
  privacyMode: boolean;
  webLLMAuto: boolean;
  localQualityPolicy: LocalQualityPolicy;
  allowLocalModelEscalation: boolean;
  allowCloudFallback: boolean;
  showRawModelDiagnostics: boolean;
  ollamaInstalledModels: string[];
  dismissedHostSuggestions: string[];
  customHostModels: string[];
  setApiKey: (provider: ProviderId, key: string) => void;
  setBaseUrl: (provider: ProviderId, url: string) => void;
  setSelectedModel: (provider: ProviderId, model: string) => void;
  setPrivacyMode: (enabled: boolean) => void;
  setLocalQualityPolicy: (policy: LocalQualityPolicy) => void;
  setAllowLocalModelEscalation: (enabled: boolean) => void;
  setAllowCloudFallback: (enabled: boolean) => void;
  setShowRawModelDiagnostics: (enabled: boolean) => void;
  setWebLLMAuto: (enabled: boolean) => void;
  setOllamaInstalledModels: (models: string[]) => void;
  dismissHostSuggestion: (id: string) => void;
  restoreHostSuggestions: () => void;
  addCustomHostModel: (tag: string) => void;
  removeCustomHostModel: (tag: string) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      apiKeys: {
        openai: '',
        anthropic: '',
        gemini: '',
        openrouter: '',
        ollama: '',
        webgpu: '',
      },
      baseUrls: PROVIDER_DEFAULT_URLS,
      selectedModels: PROVIDER_DEFAULT_MODELS,
      privacyMode: true,
      webLLMAuto: true,
      localQualityPolicy: 'auto',
      allowLocalModelEscalation: true,
      allowCloudFallback: false,
      showRawModelDiagnostics: false,
      ollamaInstalledModels: [],
      dismissedHostSuggestions: [],
      customHostModels: [],

      setApiKey: (provider, key) =>
        set((state) => ({
          apiKeys: { ...state.apiKeys, [provider]: key },
        })),

      setBaseUrl: (provider, url) =>
        set((state) => ({
          baseUrls: { ...state.baseUrls, [provider]: url },
        })),

      setSelectedModel: (provider, model) =>
        set((state) => ({
          selectedModels: { ...state.selectedModels, [provider]: model },
          ...(provider === 'webgpu' ? { webLLMAuto: false } : {}),
        })),

      setPrivacyMode: (enabled) =>
        set((state) => ({
          privacyMode: enabled,
          allowCloudFallback: enabled ? false : state.allowCloudFallback,
        })),

      setLocalQualityPolicy: (policy) => set({ localQualityPolicy: policy }),

      setAllowLocalModelEscalation: (enabled) => set({ allowLocalModelEscalation: enabled }),

      setAllowCloudFallback: (enabled) =>
        set((state) => ({
          allowCloudFallback: state.privacyMode ? false : enabled,
        })),

      setShowRawModelDiagnostics: (enabled) => set({ showRawModelDiagnostics: enabled }),
      setWebLLMAuto: (enabled) => set({ webLLMAuto: enabled }),

      setOllamaInstalledModels: (models) =>
        set({ ollamaInstalledModels: normalizeStringList(models) }),

      dismissHostSuggestion: (id) =>
        set((state) => ({
          dismissedHostSuggestions: normalizeStringList([...state.dismissedHostSuggestions, id]),
        })),

      restoreHostSuggestions: () => set({ dismissedHostSuggestions: [] }),

      addCustomHostModel: (tag) =>
        set((state) => ({
          customHostModels: normalizeStringList([...state.customHostModels, tag]),
        })),

      removeCustomHostModel: (tag) =>
        set((state) => ({
          customHostModels: state.customHostModels.filter((item) => item !== tag.trim()),
        })),
    }),
    {
      name: 'omnibox-settings-v1',
      version: 1,
      migrate: (persistedState) => ({
        ...(persistedState as Partial<SettingsState>),
        privacyMode: true,
        allowCloudFallback: false,
      }) as SettingsState,
      merge: (persistedState, currentState) => {
        const persisted =
          typeof persistedState === 'object' &&
          persistedState !== null &&
          !Array.isArray(persistedState)
            ? (persistedState as Partial<SettingsState>)
            : {}
        const nextState = {
          ...currentState,
          ...persisted,
          ollamaInstalledModels: normalizeStringList(
            persisted.ollamaInstalledModels ?? currentState.ollamaInstalledModels,
          ),
          dismissedHostSuggestions: normalizeStringList(
            persisted.dismissedHostSuggestions ?? currentState.dismissedHostSuggestions,
          ),
          customHostModels: normalizeStringList(
            persisted.customHostModels ?? currentState.customHostModels,
          ),
        }
        const privacyMode =
          typeof nextState.privacyMode === 'boolean'
            ? nextState.privacyMode
            : currentState.privacyMode

        return {
          ...nextState,
          privacyMode,
          allowCloudFallback: privacyMode ? false : nextState.allowCloudFallback,
        }
      },
    }
  )
)
