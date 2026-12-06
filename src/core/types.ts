export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type PlotBlock = { x: number; y: number; width: number; height: number; label?: string; tone?: Tone }
export type PlotPath = { points: [number, number][]; tone?: Tone }
export type PlotLayout = { width: number; height: number; blocks?: PlotBlock[]; paths?: PlotPath[] }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack'; layout?: PlotLayout; masked?: boolean }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type Snapshot = { id: string; at: string; scenario: string; parameters: Parameters; inputs: string[]; result: Result }
export type Handoff = { runId: string; at: string; note: string }

/** 峰值竞猜分组：甲 / 乙 */
export type GroupId = 'A' | 'B'
export type QuizPhase = 'guessing' | 'revealed'
/** queued=断网暂存未送达；scored=揭晓前送达的首份计分卷；practice=揭晓后送达仅练习；retry=同组重试不重复计分 */
export type SubmissionStatus = 'queued' | 'scored' | 'practice' | 'retry'
export type GuessSubmission = {
  id: string
  /** 归属题目（即演算快照 id）；换题后晚到记录仍按此归档 */
  questionId: string
  group: GroupId
  guess: number
  /** 试卷创建时刻（学员提交或断网暂存时刻） */
  createdAt: string
  /** 送达工作台时刻；暂存卷送达时补齐 */
  arrivedAt?: string
  status: SubmissionStatus
  scored: boolean
  error?: number
  score?: number
}
export type QuizQuestion = {
  /** 题目 id 与锚定演算的 runId 相同 */
  id: string
  runId: string
  createdAt: string
  phase: QuizPhase
  /** 揭晓答案：峰值流量（与演算指标同精度，L/s） */
  answer: number
  answerText: string
  /** 曲线最高瞬时流量（未取整）及出现分钟，供揭晓后对照 */
  answerExact?: number
  answerAtMinute?: number
  /** 讲师定下的揭晓时机（计划时刻），到点自动揭晓 */
  revealAt?: string
  revealedAt?: string
}
export type QuizState = {
  activeQuestionId: string | null
  /** 乙组链路模拟：断网时乙组交卷进入暂存箱，回线后送达 */
  network: 'online' | 'offline'
  questions: QuizQuestion[]
  submissions: GuessSubmission[]
  /** 是否由“一键载入课堂情景”初始化 */
  seeded: boolean
}
export type State = { items: Item[]; runs: Snapshot[]; handoffs: Handoff[]; role: Role; quiz: QuizState }
