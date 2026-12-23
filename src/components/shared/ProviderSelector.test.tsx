import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PROVIDER_MODELS_LIST } from '../../config/providers'
import { useSettingsStore } from '../../store/useSettingsStore'
import { ProviderSelector } from './ProviderSelector'

beforeEach(() => {
  useSettingsStore.persist.setOptions({
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  })
  useSettingsStore.setState({ ollamaInstalledModels: [] })
})

describe('ProviderSelector', () => {
  it('keeps installed Ollama models strictly in Installed on Ollama and places unknown selectedModel in Current selection', () => {
    useSettingsStore.setState({
      ollamaInstalledModels: ['gemma3:1b', 'qwen3:4b-instruct', 'llama3.3'],
    })

    const { container } = render(
      <ProviderSelector
        activeProvider="ollama"
        onProviderChange={vi.fn()}
        selectedModel="custom-active:7b"
        onModelChange={vi.fn()}
        availableProviders={['webgpu', 'ollama']}
      />,
    )

    const groups = Array.from(container.querySelectorAll('optgroup'))
    expect(groups.map((g) => g.getAttribute('label'))).toEqual([
      'Installed on Ollama',
      'Current selection',
      'Other presets',
    ])

    const installedValues = Array.from(groups[0].querySelectorAll('option')).map((o) => o.value)
    expect(installedValues).toEqual(['gemma3:1b', 'qwen3:4b-instruct', 'llama3.3'])

    const currentValues = Array.from(groups[1].querySelectorAll('option')).map((o) => o.value)
    expect(currentValues).toEqual(['custom-active:7b'])

    const presetValues = Array.from(groups[2].querySelectorAll('option')).map((o) => o.value)
    expect(presetValues).not.toContain('llama3.3')
    expect(presetValues).toEqual(PROVIDER_MODELS_LIST.ollama.filter((m) => m !== 'llama3.3'))
  })

  it('keeps an uninstalled preset selectedModel in Other presets instead of Installed on Ollama', () => {
    useSettingsStore.setState({
      ollamaInstalledModels: ['gemma3:1b', 'qwen3:4b-instruct'],
    })

    const { container } = render(
      <ProviderSelector
        activeProvider="ollama"
        onProviderChange={vi.fn()}
        selectedModel="llama3.3"
        onModelChange={vi.fn()}
        availableProviders={['webgpu', 'ollama']}
      />,
    )

    const groups = Array.from(container.querySelectorAll('optgroup'))
    expect(groups.map((g) => g.getAttribute('label'))).toEqual([
      'Installed on Ollama',
      'Other presets',
    ])

    const installedValues = Array.from(groups[0].querySelectorAll('option')).map((o) => o.value)
    expect(installedValues).toEqual(['gemma3:1b', 'qwen3:4b-instruct'])
    expect(installedValues).not.toContain('llama3.3')

    const presetValues = Array.from(groups[1].querySelectorAll('option')).map((o) => o.value)
    expect(presetValues).toContain('llama3.3')
  })

  it('renders flat preset options when no installed Ollama models are recorded', () => {
    const { container } = render(
      <ProviderSelector
        activeProvider="ollama"
        onProviderChange={vi.fn()}
        selectedModel="llama3.3"
        onModelChange={vi.fn()}
        availableProviders={['webgpu', 'ollama']}
      />,
    )

    expect(container.querySelectorAll('optgroup')).toHaveLength(0)
    expect(screen.getByRole('option', { name: 'llama3.3' })).toBeInTheDocument()
  })
})
