import { afterEach, describe, expect, it, vi } from 'vitest'

const generateText = vi.fn()
const openaiModel = vi.fn((id: string) => ({ provider: 'openai', id }))
const openrouterModel = vi.fn((id: string) => ({ provider: 'openrouter', id }))

vi.mock('ai', () => ({
  generateText,
  Output: { object: vi.fn(({ schema }) => ({ schema })) },
}))
vi.mock('@ai-sdk/openai', () => ({
  createOpenAI: () => openaiModel,
}))
vi.mock('@openrouter/ai-sdk-provider', () => ({
  createOpenRouter: () => openrouterModel,
}))

afterEach(() => {
  generateText.mockReset()
  openaiModel.mockClear()
  openrouterModel.mockClear()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('analyseTranscript', () => {
  it('uses gpt-6-luna with OpenRouter fallback and instructs the model to ignore background side-talk', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-openai-key')
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key')
    generateText.mockResolvedValue({
      output: {
        sentiment: 'positive',
        customerName: 'Amara',
        language: 'English',
        translation: null,
        summary: 'Amara praised the grilled fish.',
        themes: ['food quality'],
        likes: ['grilled fish'],
        dislikes: [],
      },
    })

    const { analyseTranscript } = await import('@/lib/ai/text-analysis')
    await analyseTranscript('The grilled fish was great.', 'en')

    expect(openaiModel).toHaveBeenCalledWith('gpt-6-luna')
    expect(openrouterModel).toHaveBeenCalledWith('openai/gpt-6-luna')
    expect(generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { provider: 'openai', id: 'gpt-6-luna' },
        prompt: expect.stringMatching(/ignore unrelated side conversation/i),
      }),
    )
  })
})
