import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readState, writeState } from './storage'
import { evaluate } from '../domain/analysis'
import { validateFields } from './validation'
import {
  classifyArrival,
  createQuizState,
  deliverQueuedSubmission,
  flushQueued,
  openQuestionForRun,
  scoreGuess,
  seedGuessFor,
} from '../domain/quiz'
import type { GroupId, Item, Parameters, Role, Snapshot, State } from './types'

export function createWorkspace() {
  let current: State = readState() ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator', quiz: createQuizState() }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run: Snapshot = {
          id: crypto.randomUUID(),
          at: new Date().toISOString(),
          scenario,
          parameters: { ...parameters },
          inputs: items.map(item => item.name + ' · ' + item.id),
          result: evaluate(items, parameters),
        }
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },

    // ── 峰值竞猜·揭晓台 ──────────────────────────────────────────────
    /** 以一份演算开立竞猜题（已存在则切换到该题）。 */
    openQuiz(runId: string): string {
      const run = current.runs.find(item => item.id === runId)
      if (!run) return '这份演算记录不存在。'
      const { quiz } = openQuestionForRun(current.quiz, run)
      return commit({ ...current, quiz })
    },
    selectQuestion(questionId: string) {
      if (!current.quiz.questions.some(question => question.id === questionId)) return
      commit({ ...current, quiz: { ...current.quiz, activeQuestionId: questionId } })
    },
    /** 切换乙组链路；恢复在线时按顺序送达全部断网暂存卷。 */
    setNetwork(online: boolean) {
      const quiz = online ? flushQueued(current.quiz) : { ...current.quiz, network: 'offline' as const }
      commit({ ...current, quiz })
    },
    /**
     * 提交一组猜测。乙组断网时试卷进入暂存箱（status=queued），
     * 其余情况立即送达并按揭晓阶段/首卷规则归类计分。
     */
    submitGuess(input: { questionId: string; group: GroupId; guess: number }): { error?: string; id?: string; queued?: boolean } {
      const question = current.quiz.questions.find(item => item.id === input.questionId)
      if (!question) return { error: '请先为这份演算开立峰值竞猜题。' }
      if (!Number.isFinite(input.guess)) return { error: '请填写有效的峰值猜测数值。' }
      if (input.guess < 0 || input.guess > 100000) return { error: '猜测数值应在 0–100000 L/s 之间。' }
      const id = crypto.randomUUID()
      const createdAt = new Date().toISOString()
      const draft = { id, questionId: question.id, group: input.group, guess: input.guess, createdAt, status: 'queued' as const, scored: false }
      const offline = current.quiz.network === 'offline' && input.group === 'B'
      if (offline) {
        commit({ ...current, quiz: { ...current.quiz, submissions: [...current.quiz.submissions, draft] } })
        return { id, queued: true }
      }
      const arrived = classifyArrival(current.quiz, { ...draft, arrivedAt: createdAt })
      commit({ ...current, quiz: { ...current.quiz, submissions: [...current.quiz.submissions, arrived] } })
      return { id, queued: false }
    },
    /** 手动送达一条暂存/晚到卷（模拟回线后记录抵达），仍归原题。 */
    deliverQueued(id: string): string {
      const target = current.quiz.submissions.find(item => item.id === id)
      if (!target) return '交卷记录不存在。'
      if (target.status !== 'queued') return ''
      const quiz = deliverQueuedSubmission(current.quiz, id)
      commit({ ...current, quiz })
      return ''
    },
    /** 揭晓本题峰值；已暂存但未送达的卷仍保持暂存，送达时按“揭晓后”归为练习。 */
    revealQuestion(questionId: string): string {
      const question = current.quiz.questions.find(item => item.id === questionId)
      if (!question) return '竞猜题不存在。'
      if (question.phase === 'revealed') return ''
      const questions = current.quiz.questions.map(item =>
        item.id === questionId ? { ...item, phase: 'revealed' as const, revealedAt: new Date().toISOString() } : item,
      )
      return commit({ ...current, quiz: { ...current.quiz, questions } })
    },
    /** 定下揭晓时机（计划时刻）；倒计时到点由 tickQuiz 自动揭晓。 */
    scheduleReveal(questionId: string, atIso: string): string {
      const question = current.quiz.questions.find(item => item.id === questionId)
      if (!question) return '竞猜题不存在。'
      const at = new Date(atIso).getTime()
      if (!Number.isFinite(at)) return '请选择有效的揭晓时刻。'
      if (at <= Date.now()) return '揭晓时刻需要晚于当前时间。'
      const questions = current.quiz.questions.map(item => (item.id === questionId ? { ...item, revealAt: new Date(at).toISOString() } : item))
      return commit({ ...current, quiz: { ...current.quiz, questions } })
    },
    /** 每秒由界面调用：到点自动揭晓。 */
    tickQuiz() {
      const now = Date.now()
      let changed = false
      const questions = current.quiz.questions.map(item => {
        if (item.phase === 'guessing' && item.revealAt && new Date(item.revealAt).getTime() <= now) {
          changed = true
          return { ...item, phase: 'revealed' as const, revealedAt: new Date().toISOString() }
        }
        return item
      })
      if (changed) commit({ ...current, quiz: { ...current.quiz, questions } })
    },
    /** 一键还原剧本开场：锚定指定演算开题、甲已交卷计分、乙组断网。 */
    seedScene(runId: string): string {
      const run = current.runs.find(item => item.id === runId)
      if (!run) return '请先运行一份演算，再载入课堂情景。'
      const opened = openQuestionForRun(current.quiz, run)
      let quiz: State['quiz'] = { ...opened.quiz, network: 'offline', seeded: true }
      const question = opened.question
      const hasA = quiz.submissions.some(item => item.questionId === question.id && item.group === 'A')
      if (!hasA) {
        const at = new Date(Date.now() - 6 * 60 * 1000).toISOString()
        const guess = seedGuessFor(question)
        const paper = {
          id: crypto.randomUUID(),
          questionId: question.id,
          group: 'A' as GroupId,
          guess,
          createdAt: at,
          arrivedAt: at,
          status: 'scored' as const,
          scored: true,
          ...scoreGuess(guess, question.answer),
        }
        quiz = { ...quiz, submissions: [...quiz.submissions, paper] }
      }
      return commit({ ...current, quiz })
    },
    resetQuiz() {
      commit({ ...current, quiz: createQuizState() })
    },
  }
}

export const workspace = createWorkspace()
