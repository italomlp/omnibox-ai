import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const scenario = vi.hoisted(() => ({ mode: 'error' as 'error' | 'stream' }))

vi.mock('../../hooks/useInference', () => ({
  useInference: () => {
    const [errorMsg, setErrorMsg] = React.useState<string | null>(null)
    return {
      activeProvider: 'ollama', setActiveProvider: vi.fn(), selectedModel: 'test-model',
      setSelectedModel: vi.fn(), availableProviders: ['ollama'], isProcessing: false,
      errorMsg, clearError: () => setErrorMsg(null), abort: vi.fn(),
      runInference: async (options: { onChunk: (value: string) => void }) => {
        if (scenario.mode === 'error') { setErrorMsg('The provider returned an empty response.'); return }
        options.onChunk('A digit matches.')
        await new Promise(() => {})
      },
      webLLM: { isLoading: false, loadPercent: 0, speed: '', loadProgress: '' },
    }
  },
}))

import { RegexInterpreterToolPage } from './RegexInterpreterToolPage'

describe('Regex inference failure', () => {
  it('advances zero-width Unicode matches by code point', () => {
    render(<RegexInterpreterToolPage />)
    fireEvent.change(screen.getByLabelText('Pattern'), { target: { value: '(?=)' } })
    fireEvent.change(screen.getByLabelText('Flags'), { target: { value: 'u' } })
    fireEvent.change(screen.getByLabelText('Test text'), { target: { value: '😀' } })
    expect(screen.getByText(/#1 @ 0:/)).toBeInTheDocument()
    expect(screen.getByText(/#2 @ 2:/)).toBeInTheDocument()
    expect(screen.queryByText(/#3 @/)).not.toBeInTheDocument()
  })

  it('retains UTF-16 code-unit positions without the Unicode flag', () => {
    render(<RegexInterpreterToolPage />)
    fireEvent.change(screen.getByLabelText('Pattern'), { target: { value: '(?=)' } })
    fireEvent.change(screen.getByLabelText('Test text'), { target: { value: '😀' } })
    expect(screen.getByText(/#1 @ 0:/)).toBeInTheDocument()
    expect(screen.getByText(/#2 @ 1:/)).toBeInTheDocument()
    expect(screen.getByText(/#3 @ 2:/)).toBeInTheDocument()
    expect(screen.queryByText(/#4 @/)).not.toBeInTheDocument()
  })

  it('shows an error rather than remaining in the running state', async () => {
    scenario.mode = 'error'
    render(<RegexInterpreterToolPage />)
    fireEvent.change(screen.getByLabelText('Pattern'), { target: { value: '^[0-9]+$' } })
    fireEvent.click(screen.getByRole('button', { name: /^Explain Regex$/ }))
    expect(await screen.findAllByText('The provider returned an empty response.')).not.toHaveLength(0)
    expect(screen.getByText('Explain Regex failed.')).toBeInTheDocument()
    expect(screen.queryByText(/Processing regex explanation/)).not.toBeInTheDocument()
  })

  it('shows received text while inference is still running', async () => {
    scenario.mode = 'stream'
    render(<RegexInterpreterToolPage />)
    fireEvent.change(screen.getByLabelText('Pattern'), { target: { value: '^[0-9]+$' } })
    fireEvent.click(screen.getByRole('button', { name: /^Explain Regex$/ }))
    expect(await screen.findByDisplayValue('A digit matches.')).toBeInTheDocument()
    expect(screen.getByText(/Processing regex explanation/)).toBeInTheDocument()
  })

})
