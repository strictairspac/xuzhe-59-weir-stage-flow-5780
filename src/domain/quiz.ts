import type {
  GuessSubmission,
  GroupId,
  QuizQuestion,
  QuizState,
  Result,
  Snapshot,
} from '../core/types'

export const GROUPS: { id: GroupId; label: string; short: string }[] = [
  { id: 'A', label: '甲组', short: '甲' },
  { id: 'B', label: '乙组', short: '乙' },
]

export const GROUP_LABEL: Record<GroupId, string> = { A: '甲组', B: '乙组' }

export function createQuizState(): QuizState {
  return { activeQuestionId: null, network: 'online', questions: [], submissions: [], seeded: false }
}

/** 从一份演算中提取本题要猜的峰值（峰值流量指标，单位 L/s）。 */
export function peakOfRun(run: Snapshot): {
  answer: number
  answerText: string
  exact?: number
  minute?: number
} {
  const metric = run.result.metrics.find(item => item.label.includes('峰值'))
  const matched = metric?.value.match(/-?\d+(?:\.\d+)?/)
  const fromMetric = matched ? Number(matched[0]) : Number.NaN
  let exact: number | undefined
  let minute: number | undefined
  const marks = run.result.plot.marks
  if (marks.length) {
    const top = marks.reduce((best, mark) => (mark.value > best.value ? mark : best), marks[0])
    exact = top.value
    const minuteMatch = top.label.match(/-?\d+(?:\.\d+)?/)
    minute = minuteMatch ? Number(minuteMatch[0]) : undefined
  }
  const answer = Number.isFinite(fromMetric) ? fromMetric : (exact ?? 0)
  return { answer, answerText: metric?.value ?? `${answer} L/s`, exact, minute }
}

/** 为一份演算开立（或取回）竞猜题，并把它设为当前题。题目 id 等于 runId，保证归档稳定。 */
export function openQuestionForRun(quiz: QuizState, run: Snapshot): { quiz: QuizState; question: QuizQuestion } {
  const existing = quiz.questions.find(question => question.runId === run.id)
  if (existing) {
    return { quiz: { ...quiz, activeQuestionId: existing.id }, question: existing }
  }
  const peak = peakOfRun(run)
  const question: QuizQuestion = {
    id: run.id,
    runId: run.id,
    createdAt: new Date().toISOString(),
    phase: 'guessing',
    answer: peak.answer,
    answerText: peak.answerText,
    answerExact: peak.exact,
    answerAtMinute: peak.minute,
  }
  return {
    quiz: { ...quiz, questions: [question, ...quiz.questions], activeQuestionId: question.id },
    question,
  }
}

/** 课堂计分规则：与揭晓峰值的绝对偏差每 0.1 L/s 扣 10 分，扣完为止；猜中为 100 分。 */
export function scoreGuess(guess: number, answer: number): { error: number; score: number } {
  const error = Math.round(Math.abs(guess - answer) * 100) / 100
  return { error, score: Math.max(0, 100 - Math.round(error * 100)) }
}

/** 该演算是否仍是未揭晓的竞猜题——此时峰值必须在所有结果视图中保密。 */
export function isPeakHidden(quiz: QuizState, runId: string): boolean {
  const question = quiz.questions.find(item => item.runId === runId)
  return Boolean(question && question.phase === 'guessing')
}

/**
 * 揭晓前的结果脱敏：隐藏峰值指标、各时点瞬时流量药丸/误差范围与曲线数值，
 * 但保留累计过水等与峰值无关的演算结论（用于辨认题卷）。
 */
export function redactResult(result: Result): Result {
  return {
    ...result,
    metrics: result.metrics.map(metric =>
      metric.label.includes('峰值')
        ? { ...metric, value: '待揭晓', detail: '本题峰值在讲师揭晓前对学员保密' }
        : metric,
    ),
    findings: result.findings.map(finding => ({
      ...finding,
      value: /L\/s\s*$/.test(finding.value) ? '•••' : finding.value,
      detail: finding.detail.replace(/瞬时范围\s*[\d.]+\s*[–-]\s*[\d.]+\s*L\/s[。.]?/g, '瞬时流量已随峰值答案保密。'),
    })),
    plot: { ...result.plot, masked: true },
  }
}

export function visibleResult(quiz: QuizState, run: Snapshot): Result {
  return isPeakHidden(quiz, run.id) ? redactResult(run.result) : run.result
}

/**
 * 试卷“送达”时按当时题目阶段归类：
 * - 题目仍在猜值阶段且该组尚无计分卷：首份送达卷计一次分；
 * - 题目已揭晓：只作练习；
 * - 该组已有计分卷：本次为重试，不重复计分。
 */
export function classifyArrival(quiz: QuizState, submission: GuessSubmission): GuessSubmission {
  const question = quiz.questions.find(item => item.id === submission.questionId)
  const alreadyScored = quiz.submissions.some(
    item => item.questionId === submission.questionId && item.group === submission.group && item.scored,
  )
  if (!question || question.phase === 'revealed') {
    return { ...submission, status: 'practice', scored: false }
  }
  if (alreadyScored) {
    return { ...submission, status: 'retry', scored: false }
  }
  const result = scoreGuess(submission.guess, question.answer)
  return { ...submission, status: 'scored', scored: true, ...result }
}

/** 送达一条断网暂存卷（晚到记录在此刻才按原题阶段归类，questionId 始终不变）。 */
export function deliverQueuedSubmission(quiz: QuizState, id: string): QuizState {
  const target = quiz.submissions.find(item => item.id === id)
  if (!target || target.status !== 'queued') return quiz
  const arrived: GuessSubmission = { ...target, arrivedAt: new Date().toISOString() }
  const classified = classifyArrival(quiz, arrived)
  return {
    ...quiz,
    network: 'online',
    submissions: quiz.submissions.map(item => (item.id === id ? classified : item)),
  }
}

/** 回线时按创建顺序送达全部暂存卷。 */
export function flushQueued(quiz: QuizState): QuizState {
  let next: QuizState = { ...quiz, network: 'online' }
  const queued = next.submissions.filter(item => item.status === 'queued').sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  for (const item of queued) next = deliverQueuedSubmission(next, item.id)
  return next
}

export type GroupPaperView = {
  status: 'scored' | 'practice' | 'retry' | 'queued' | 'none'
  paper?: GuessSubmission
  text: string
  tone: 'good' | 'warn' | 'neutral'
}

/** 取某组在某题上的当前展示状态：计分卷优先，其次最新到达卷，再看暂存。 */
export function groupPaperView(quiz: QuizState, questionId: string, group: GroupId): GroupPaperView {
  const papers = quiz.submissions
    .filter(item => item.questionId === questionId && item.group === group)
    .sort((a, b) => (b.arrivedAt ?? b.createdAt).localeCompare(a.arrivedAt ?? a.createdAt))
  const scored = papers.find(item => item.scored)
  if (scored) {
    return {
      status: 'scored',
      paper: scored,
      tone: 'good',
      text: `已交卷并计分 · 猜 ${scored.guess} L/s · 误差 ${scored.error ?? 0} · ${scored.score ?? 0} 分`,
    }
  }
  const latestArrived = papers.find(item => item.arrivedAt)
  if (latestArrived) {
    if (latestArrived.status === 'practice') return { status: 'practice', paper: latestArrived, tone: 'neutral', text: `已交卷（揭晓后）· 猜 ${latestArrived.guess} L/s · 仅作练习不计分` }
    return { status: 'retry', paper: latestArrived, tone: 'warn', text: `重试已收到 · 猜 ${latestArrived.guess} L/s · 不重复计分` }
  }
  const queued = papers.find(item => item.status === 'queued')
  if (queued) return { status: 'queued', paper: queued, tone: 'warn', text: `断网暂存中 · 猜 ${queued.guess} L/s · 回线送达后归类` }
  if (quiz.network === 'offline' && group === 'B') return { status: 'none', tone: 'warn', text: '乙组断网 · 回线后才能交卷计分' }
  return { status: 'none', tone: 'neutral', text: group === 'A' ? '甲组尚未交卷' : '乙组尚未交卷' }
}

/** 揭晓决策的后果说明：明确哪组在等、哪组会失去计分机会。 */
export function consequenceText(quiz: QuizState, questionId: string): string {
  const question = quiz.questions.find(item => item.id === questionId)
  if (!question) return ''
  if (question.phase === 'revealed') return '本题已揭晓：此后收到的试卷只作练习，重试不重复计分。'
  const papers = quiz.submissions.filter(item => item.questionId === questionId)
  const bScored = papers.some(item => item.group === 'B' && item.scored)
  const bQueued = papers.some(item => item.group === 'B' && item.status === 'queued')
  const bArrived = papers.some(item => item.group === 'B' && Boolean(item.arrivedAt))
  if (bScored) {
    return '甲组已计分，乙组也已在揭晓前交卷计分：现在揭晓可同时公布两组峰值与成绩；之后的补交、重试只作练习且不重复计分。'
  }
  if (bQueued) {
    return '乙组有一份断网暂存卷尚未送达：若现在揭晓，该卷送达后只作练习，乙组将失去本次计分机会。请先点“乙组已回线”送达暂存卷，再揭晓。'
  }
  if (quiz.network === 'offline') {
    return '甲组已交卷计分；乙组仍断网、尚未送达试卷。现在揭晓：甲组照常计分，乙组要等回线，但将失去本次“揭晓前交卷计分”的机会，回线后补交仅作练习。若要给乙组机会，请先恢复乙组链路并收到其交卷。'
  }
  if (!bArrived) {
    return '乙组已回线但尚未交卷：现在揭晓将使乙组失去本次计分机会；可等乙组在揭晓前完成交卷后再揭晓。'
  }
  return '两组均已有揭晓前送达的试卷：现在揭晓即可按首份卷计分，重试不重复计分。'
}

/** 一键载入本幕时给甲组的演示猜值（贴近峰值但不猜中，保证计分与误差展示有内容）。 */
export function seedGuessFor(question: QuizQuestion): number {
  const value = question.answer >= 5 ? Math.round(question.answer * 0.9 * 10) / 10 : Math.round(question.answer * 0.9 * 100) / 100
  return value > 0 ? value : question.answer
}
