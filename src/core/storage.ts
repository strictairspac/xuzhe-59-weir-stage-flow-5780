import { meta } from './workspace'
import { createQuizState } from '../domain/quiz'
import type { QuizState, State } from './types'

const key = meta.slug + ':workspace:v1'

function normalizeQuiz(raw: unknown): QuizState {
  const base = createQuizState()
  if (!raw || typeof raw !== 'object') return base
  const data = raw as Partial<QuizState>
  return {
    activeQuestionId: typeof data.activeQuestionId === 'string' ? data.activeQuestionId : null,
    network: data.network === 'offline' ? 'offline' : 'online',
    questions: Array.isArray(data.questions) ? (data.questions as QuizState['questions']) : [],
    submissions: Array.isArray(data.submissions) ? (data.submissions as QuizState['submissions']) : [],
    seeded: Boolean(data.seeded),
  }
}

export function readState(): State | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.runs) || !Array.isArray(data.handoffs)) return
    if (!['operator', 'reviewer', 'reader'].includes(data.role)) return
    return { ...data, quiz: normalizeQuiz(data.quiz) } as State
  } catch {
    return undefined
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}
