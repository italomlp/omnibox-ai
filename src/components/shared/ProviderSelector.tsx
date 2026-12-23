import React from 'react'
import { PROVIDER_MODELS_LIST } from '../../config/providers'
import type { ProviderId } from '../../config/providers'
import { useSettingsStore } from '../../store/useSettingsStore'
import { WebLLMModelPicker } from './WebLLMModelPicker'

interface ProviderSelectorProps {
  activeProvider: ProviderId;
  onProviderChange: (provider: ProviderId) => void;
  selectedModel: string;
  onModelChange: (model: string) => void;
  availableProviders: ProviderId[];
}

export const ProviderSelector: React.FC<ProviderSelectorProps> = ({
  activeProvider,
  onProviderChange,
  selectedModel,
  onModelChange,
  availableProviders,
}) => {
  const ollamaInstalledModels = useSettingsStore((state) => state.ollamaInstalledModels)

  return (
    <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-end sm:gap-3">
      <div className="flex min-w-0 flex-col gap-1 sm:w-auto">
        <label className="text-[10px] theme-text-faint font-semibold uppercase">Provider</label>
        <select
          value={activeProvider}
          onChange={(e) => onProviderChange(e.target.value as ProviderId)}
          className="control-standard model-control min-w-0 h-9 w-full cursor-pointer rounded-md px-3 text-xs sm:w-56"
        >
          {availableProviders.map((prov) => (
            <option key={prov} value={prov}>
              {prov === 'webgpu'
                ? 'Tier 1: WebGPU (Local)'
                : prov === 'ollama'
                ? 'Tier 2: Ollama (Local)'
                : `Tier 3: ${prov}`}
            </option>
          ))}
        </select>
      </div>

      <div className="flex min-w-0 flex-col gap-1 sm:w-auto">
        <label className="text-[10px] theme-text-faint font-semibold uppercase">Model</label>
        {activeProvider === 'webgpu' ? (
          <WebLLMModelPicker
            value={selectedModel}
            onChange={(model) => {
              onModelChange(model)
            }}
            menuMode="portal"
            className="w-full min-w-0 sm:max-w-[28rem]"
          />
        ) : (
          <select
            value={selectedModel}
            onChange={(e) => onModelChange(e.target.value)}
            className="control-standard model-control min-w-0 h-9 w-full cursor-pointer rounded-md px-3 text-xs sm:w-64"
          >
            {activeProvider === 'ollama' && ollamaInstalledModels.length > 0 ? (
              (() => {
                const remainingPresets = PROVIDER_MODELS_LIST.ollama.filter(
                  (model) => !ollamaInstalledModels.includes(model),
                )
                const hasCustomSelection =
                  Boolean(selectedModel) &&
                  !ollamaInstalledModels.includes(selectedModel) &&
                  !PROVIDER_MODELS_LIST.ollama.includes(selectedModel)

                return (
                  <>
                    <optgroup label="Installed on Ollama">
                      {ollamaInstalledModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </optgroup>
                    {hasCustomSelection && (
                      <optgroup label="Current selection">
                        <option value={selectedModel}>{selectedModel}</option>
                      </optgroup>
                    )}
                    {remainingPresets.length > 0 && (
                      <optgroup label="Other presets">
                        {remainingPresets.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </>
                )
              })()
            ) : (
              (() => {
                const list = PROVIDER_MODELS_LIST[activeProvider] || []
                if (selectedModel && !list.includes(selectedModel)) {
                  return [...list, selectedModel]
                }
                return list
              })().map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))
            )}
          </select>
        )}
      </div>
    </div>
  )
}
