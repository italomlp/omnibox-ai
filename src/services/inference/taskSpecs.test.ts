import { describe, expect, it } from 'vitest'
import { buildTaskPromptBundle, buildTaskRepairPromptBundle } from './taskSpecs'

const failure = { ok: false as const, error: 'Invalid result', issues: [{ code: 'bad_evidence', message: 'Quote source exactly.' }], rawText: '{"bad":"output"}' }

describe('structured repair prompts', () => {
  it('includes original input, previous output, and actionable validation feedback', () => {
    const grammar = buildTaskRepairPromptBundle('grammar', { text: 'Original sentence' }, failure)
    const tone = buildTaskRepairPromptBundle('tone', { text: 'Original message', profile: { diplomatic: 1, executive: 2, critical: 3, assertive: 4 } }, failure)
    const career = buildTaskRepairPromptBundle('gap-analysis', { resumeText: 'Resume evidence', jobDescription: 'Job requirement' }, failure)
    for (const prompt of [grammar, tone, career]) {
      expect(prompt.userPrompt).toContain(failure.rawText)
      expect(prompt.systemPrompt).toContain('Quote source exactly.')
    }
    expect(grammar.userPrompt).toContain('Original sentence')
    expect(tone.userPrompt).toContain('Original message')
    expect(tone.userPrompt).toContain('"diplomatic": 1')
    expect(career.userPrompt).toContain('Resume evidence')
    expect(career.userPrompt).toContain('Job requirement')
    expect(career.systemPrompt).toContain('requirement must be an exact quote from the job description')
    expect(buildTaskPromptBundle('gap-analysis', { resumeText: 'Resume evidence', jobDescription: 'Job requirement' }).systemPrompt).toContain('requirement must be an exact quote from the job description')
  })
})
