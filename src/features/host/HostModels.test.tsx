import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { HostModels } from './HostModels'

describe('Host models', () => {
  it('shows the privacy restriction and makes no automatic requests', () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    render(<HostModels privacyMode onSelect={() => {}} />)
    expect(screen.getByText(/Disable privacy mode to manage Host models/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /check installed models/i })).toBeDisabled()
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockRestore()
  })
})
