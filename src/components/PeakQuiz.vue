<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import {
  GROUPS,
  consequenceText,
  groupPaperView,
} from '../domain/quiz'
import type { GroupPaperView } from '../domain/quiz'
import type { GroupId, GuessSubmission, QuizQuestion } from '../core/types'

const props = defineProps<{ runCurrent: () => string; runCanonical: () => string }>()

const app = useWorkspace()
const quiz = computed(() => app.state.quiz)
const runs = computed(() => app.state.runs)

const question = computed<QuizQuestion | null>(
  () => quiz.value.questions.find(item => item.id === quiz.value.activeQuestionId) ?? null,
)

type TimingMode = 'now' | 'wait' | 'schedule'
const timingMode = ref<TimingMode>('wait')
const waitMinutes = ref(5)
const scheduleAt = ref(defaultLocalInput(new Date(Date.now() + 10 * 60 * 1000)))
const confirming = ref(false)
const resetConfirm = ref(false)
const projector = ref(false)
const onlyCurrent = ref(false)
const setupError = ref('')
const notice = ref('')
const nowTick = ref(Date.now())
const drafts = reactive<Record<GroupId, number | string>>({ A: '', B: '' })
const feedback = reactive<Record<GroupId, string>>({ A: '', B: '' })

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  workspace.tickQuiz()
  timer = setInterval(() => {
    nowTick.value = Date.now()
    workspace.tickQuiz()
  }, 1000)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})

watch(() => quiz.value.activeQuestionId, () => {
  confirming.value = false
  resetConfirm.value = false
  drafts.A = ''
  drafts.B = ''
  feedback.A = ''
  feedback.B = ''
})

function defaultLocalInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const countdown = computed(() => {
  const at = question.value?.revealAt
  if (!at || question.value?.phase !== 'guessing') return ''
  const ms = new Date(at).getTime() - nowTick.value
  if (ms <= 0) return '到点自动揭晓中…'
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)} 分 ${String(total % 60).padStart(2, '0')} 秒`
})

const consequence = computed(() => (question.value ? consequenceText(quiz.value, question.value.id) : ''))

function runCurrentAndOpen(): boolean {
  setupError.value = ''
  const error = props.runCurrent()
  if (error) {
    setupError.value = error
    return false
  }
  const run = workspace.state().runs[0]
  if (run) workspace.openQuiz(run.id)
  return true
}

function seedScene() {
  setupError.value = ''
  notice.value = ''
  if (!workspace.state().runs.length) {
    // 没有现成题卷时，按课堂标准演练方案（三角板小流量对照，累计 268.6 L）生成题卷。
    const error = props.runCanonical()
    if (error) {
      setupError.value = error
      return
    }
  }
  const run = workspace.state().runs[0]
  const error = workspace.seedScene(run.id)
  if (error) setupError.value = error
  else notice.value = '已载入课堂情景：甲组已交卷计分，乙组断网待回线。'
}

function openRun(runId: string) {
  setupError.value = ''
  workspace.openQuiz(runId)
}

function runLabel(runId: string): string {
  const run = runs.value.find(item => item.id === runId)
  return run ? run.scenario : '原题演算'
}

function setNetwork(online: boolean) {
  const queuedBefore = quiz.value.submissions.filter(item => item.status === 'queued').length
  workspace.setNetwork(online)
  if (online) {
    const delivered = queuedBefore
    notice.value = delivered > 0 ? `乙组链路已恢复，${delivered} 份暂存/晚到试卷已送达并按原题归档。` : '乙组链路已恢复，可以交卷。'
  } else {
    notice.value = '已模拟乙组断网：乙组交卷将进入暂存箱，回线后才送达归类。'
  }
}

function submit(group: GroupId) {
  feedback[group] = ''
  setupError.value = ''
  if (!question.value) return
  const raw = drafts[group]
  const guess = typeof raw === 'number' ? raw : Number(String(raw).trim())
  const result = workspace.submitGuess({ questionId: question.value.id, group, guess })
  if (result.error) {
    feedback[group] = result.error
    return
  }
  drafts[group] = ''
  const record = workspace.state().quiz.submissions.find(item => item.id === result.id)
  if (result.queued) {
    feedback[group] = '乙组当前断网：试卷已暂存到交卷箱，回线送达后才按阶段计分。'
  } else if (record?.status === 'scored') {
    feedback[group] = `已交卷：作为本组首份揭晓前试卷计一次分（误差 ${record.error ?? 0} L/s，当前 ${record.score ?? 0} 分）。`
  } else if (record?.status === 'practice') {
    feedback[group] = '本题已揭晓：这份卷只作练习，不计分。'
  } else {
    feedback[group] = '重试已收到：计分仍以首份有效卷为准，不重复计分。'
  }
}

function deliver(row: GuessSubmission) {
  const error = workspace.deliverQueued(row.id)
  if (error) {
    setupError.value = error
    return
  }
  notice.value = `晚到试卷已送达，仍归属原题「${runLabel(row.questionId)}」。`
}

function armWait() {
  if (!question.value) return
  const minutes = Number(waitMinutes.value)
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 120) {
    setupError.value = '等待时限请填 1–120 分钟。'
    return
  }
  setupError.value = ''
  const error = workspace.scheduleReveal(question.value.id, new Date(Date.now() + minutes * 60000).toISOString())
  if (error) setupError.value = error
  else notice.value = `揭晓时机已定下：${minutes} 分钟后自动揭晓；在此之前乙组回线交卷仍可计分。`
}

function armSchedule() {
  if (!question.value) return
  const at = new Date(scheduleAt.value)
  if (Number.isNaN(at.getTime())) {
    setupError.value = '请选择有效的揭晓时刻。'
    return
  }
  setupError.value = ''
  const error = workspace.scheduleReveal(question.value.id, at.toISOString())
  if (error) setupError.value = error
  else notice.value = `揭晓时机已定下：${rowTime(at.toISOString())} 到点自动揭晓。`
}

function askReveal() {
  if (!question.value) return
  if (question.value.phase === 'revealed') {
    document.querySelector('[data-testid="revealed-banner"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    return
  }
  confirming.value = true
}

function doReveal() {
  if (!question.value) return
  const error = workspace.revealQuestion(question.value.id)
  confirming.value = false
  if (error) setupError.value = error
  else notice.value = '答案已揭晓：此后收到的试卷只作练习。'
}

function resetQuiz() {
  if (!resetConfirm.value) {
    resetConfirm.value = true
    return
  }
  workspace.resetQuiz()
  resetConfirm.value = false
  projector.value = false
  notice.value = '竞猜演练记录已清空，可重新载入课堂情景。'
}

const ledgerRows = computed(() => {
  const rows = [...quiz.value.submissions].sort((a, b) =>
    (b.arrivedAt ?? b.createdAt).localeCompare(a.arrivedAt ?? a.createdAt),
  )
  const current = question.value
  return onlyCurrent.value && current ? rows.filter(row => row.questionId === current.id) : rows
})

const activeViews = computed(() => {
  if (!question.value) return null
  return {
    A: groupPaperView(quiz.value, question.value.id, 'A'),
    B: groupPaperView(quiz.value, question.value.id, 'B'),
  }
})

function viewOf(group: GroupId): GroupPaperView {
  return activeViews.value?.[group] ?? { status: 'none', tone: 'neutral', text: '' }
}

function statusText(status: GroupPaperView['status']): string {
  const labels: Record<GroupPaperView['status'], string> = {
    queued: '暂存·未送达',
    scored: '计分',
    practice: '练习·不计分',
    retry: '重试·不重复计分',
    none: '未交卷',
  }
  return labels[status]
}
function statusTone(status: GuessSubmission['status'] | 'none'): 'good' | 'warn' | 'neutral' {
  if (status === 'scored') return 'good'
  if (status === 'queued' || status === 'retry') return 'warn'
  return 'neutral'
}
function rowStatusTone(row: GuessSubmission): 'good' | 'warn' | 'neutral' {
  return statusTone(row.status)
}

/** 组卡头部的短状态徽标；完整状态说明放在下方 detail 行（含 testid 供核对）。 */
function badgeText(group: GroupId): string {
  const view = viewOf(group)
  switch (view.status) {
    case 'scored': return '已交卷 · 计分'
    case 'practice': return '已交卷 · 仅练习'
    case 'retry': return '重试 · 不重复计分'
    case 'queued': return '断网暂存 · 待送达'
    default:
      return quiz.value.network === 'offline' && group === 'B' ? '乙组断网' : '未交卷'
  }
}
</script>

<template>
  <section class="panel quiz-panel" data-testid="peak-quiz" aria-labelledby="quiz-heading">
    <header class="quiz-heading">
      <div>
        <h2 id="quiz-heading">峰值竞猜 · 揭晓台</h2>
        <p>讲师拿一份演算请甲乙两组猜峰值；在这里定下揭晓时机，控制乙组断网与回线交卷。</p>
      </div>
    </header>

    <div class="quiz-toolbar">
      <div class="quiz-toolbar-copy">
        <strong>题卷来自工作台演算</strong>
        <small>选定一份演算开立竞猜题；揭晓前，本题峰值在工作台结果与「讲师交接 · 演算历史」中均显示为待揭晓。</small>
      </div>
      <div class="actions">
        <AppButton primary data-testid="quiz-seed-scene" @click="seedScene">一键载入课堂情景（甲已交卷 · 乙断网）</AppButton>
        <AppButton secondary data-testid="quiz-new-run" @click="runCurrentAndOpen">用当前方案演算并开新题</AppButton>
        <AppButton secondary data-testid="projector-open" :disabled="!question" @click="projector = true">投影模式</AppButton>
        <AppButton v-if="quiz.questions.length" class="small-button" data-testid="quiz-reset" @click="resetQuiz">
          {{ resetConfirm ? '确认清空竞猜记录？' : '重置演练' }}
        </AppButton>
      </div>
    </div>

    <div class="quiz-run-list" aria-label="选择竞猜题卷">
      <button
        v-for="run in runs"
        :key="run.id"
        type="button"
        class="quiz-run"
        :class="{ active: question?.runId === run.id }"
        :aria-pressed="question?.runId === run.id"
        :data-testid="'quiz-run'"
        :data-run-id="run.id"
        @click="openRun(run.id)"
      >
        <strong>{{ run.scenario }}</strong>
        <small>{{ rowTime(run.at) }} · {{ run.result.headline }}</small>
        <StatusPill v-if="quiz.questions.some(q => q.runId === run.id && q.phase === 'revealed')" tone="good">已揭晓</StatusPill>
        <StatusPill v-else-if="quiz.questions.some(q => q.runId === run.id)" tone="warn">竞猜中 · 峰值保密</StatusPill>
        <StatusPill v-else tone="neutral">未开题</StatusPill>
      </button>
      <div v-if="!runs.length" class="empty quiz-empty">
        还没有演算题卷。可在下方运行演算后点选上方题卷，或直接点「一键载入课堂情景」：无演算时会自动按「三角板小流量对照」生成题卷（累计过水 268.6 L、峰值 0.7 L/s），并摆好甲已交卷、乙断网的开场。
      </div>
    </div>

    <p v-if="setupError" class="feedback" role="alert" data-testid="quiz-setup-error">{{ setupError }}</p>
    <p v-if="notice" class="quiz-notice" role="status" data-testid="quiz-notice">{{ notice }}</p>

    <template v-if="question && activeViews">
      <div class="quiz-grid">
        <!-- 揭晓时机决策 -->
        <section class="quiz-decision" aria-labelledby="timing-heading">
          <h3 id="timing-heading">① 定下揭晓时机</h3>
          <div class="timing-options" role="radiogroup" aria-label="揭晓时机">
            <label class="timing-option" :class="{ active: timingMode === 'now' }">
              <input v-model="timingMode" type="radio" name="reveal-timing" value="now" data-testid="timing-now" />
              <span><strong>立即揭晓</strong><small>趁甲组还记得读尺过程，马上公布峰值</small></span>
            </label>
            <label class="timing-option" :class="{ active: timingMode === 'wait' }">
              <input v-model="timingMode" type="radio" name="reveal-timing" value="wait" data-testid="timing-wait" />
              <span><strong>等待乙组回线交卷</strong><small>给乙组一次揭晓前交卷计分的机会</small></span>
            </label>
            <label class="timing-option" :class="{ active: timingMode === 'schedule' }">
              <input v-model="timingMode" type="radio" name="reveal-timing" value="schedule" data-testid="timing-schedule" />
              <span><strong>定时揭晓</strong><small>设定具体时刻，到点自动揭晓</small></span>
            </label>
          </div>

          <label v-if="timingMode === 'wait'" class="field timing-field">
            <span>等待时限（分钟，到点自动揭晓）</span>
            <input v-model.number="waitMinutes" type="number" min="1" max="120" step="1" data-testid="wait-minutes" />
          </label>
          <label v-if="timingMode === 'schedule'" class="field timing-field">
            <span>揭晓时刻</span>
            <input v-model="scheduleAt" type="datetime-local" data-testid="reveal-at-input" />
          </label>

          <div class="actions timing-actions">
            <AppButton v-if="timingMode === 'wait'" primary data-testid="reveal-arm-wait" @click="armWait">设定等待时机</AppButton>
            <AppButton v-if="timingMode === 'schedule'" primary data-testid="reveal-schedule" @click="armSchedule">设定揭晓时刻</AppButton>
            <AppButton primary data-testid="reveal-button" @click="askReveal">{{ question.phase === 'revealed' ? '查看已揭晓答案' : '揭晓峰值答案' }}</AppButton>
          </div>

          <p v-if="question.revealAt && question.phase === 'guessing'" class="countdown" data-testid="reveal-countdown">
            已定下揭晓时机：{{ rowTime(question.revealAt) }} · 剩余 {{ countdown }}
          </p>

          <p class="quiz-consequence" data-testid="consequence">{{ consequence }}</p>

          <div v-if="confirming && question.phase === 'guessing'" class="reveal-confirm" role="dialog" aria-label="确认揭晓">
            <p><strong>确认现在揭晓？</strong></p>
            <p>{{ consequence }}</p>
            <div class="actions">
              <AppButton primary data-testid="reveal-confirm" @click="doReveal">确认揭晓</AppButton>
              <AppButton secondary data-testid="reveal-cancel" @click="confirming = false">再等一等</AppButton>
            </div>
          </div>
        </section>

        <!-- 网络与两组交卷 -->
        <section class="quiz-groups" aria-labelledby="groups-heading">
          <h3 id="groups-heading">② 两组猜卷与链路</h3>
          <div class="network-bar">
            <span class="network-label">乙组链路</span>
            <div class="seg" role="group" aria-label="乙组网络模拟">
              <button type="button" :aria-pressed="quiz.network === 'online'" data-testid="net-online" @click="setNetwork(true)">已回线（在线）</button>
              <button type="button" :aria-pressed="quiz.network === 'offline'" data-testid="net-offline" @click="setNetwork(false)">断网</button>
            </div>
            <StatusPill :tone="quiz.network === 'online' ? 'good' : 'warn'" data-testid="network-pill">
              {{ quiz.network === 'online' ? '在线 · 可交卷' : '断网 · 交卷暂存' }}
            </StatusPill>
          </div>

          <div class="group-cards">
            <article
              v-for="group in GROUPS"
              :key="group.id"
              class="group-card"
              :data-group="group.id"
              :data-testid="'group-card-' + group.id"
            >
              <header class="group-head">
                <h4>{{ group.label }}</h4>
                <StatusPill :tone="viewOf(group.id).tone" :data-testid="'group-badge-' + group.id">{{ badgeText(group.id) }}</StatusPill>
              </header>
              <p class="group-detail" :data-testid="'group-status-' + group.id">{{ viewOf(group.id).text }}</p>
              <form class="guess-form" @submit.prevent="submit(group.id)">
                <label class="field">
                  <span>猜测峰值（L/s）</span>
                  <input
                    v-model.number="drafts[group.id]"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100000"
                    inputmode="decimal"
                    :data-testid="'guess-input-' + group.id"
                    :placeholder="question.phase === 'revealed' ? '练习猜值，不计分' : '输入本组峰值猜测'"
                  />
                </label>
                <AppButton type="submit" primary :data-testid="'guess-submit-' + group.id">
                  {{ question.phase === 'revealed' ? '提交练习卷' : '交卷' }}
                </AppButton>
              </form>
              <p v-if="feedback[group.id]" class="feedback" role="status" :data-testid="'guess-feedback-' + group.id">{{ feedback[group.id] }}</p>
              <div
                v-if="question.phase === 'revealed'"
                class="score-line"
                :data-testid="'score-' + group.id"
              >
                <template v-if="viewOf(group.id).status === 'scored' && viewOf(group.id).paper">
                  计分卷：猜 {{ viewOf(group.id).paper!.guess }} L/s，误差 {{ viewOf(group.id).paper!.error }} L/s，<strong>{{ viewOf(group.id).paper!.score }} 分</strong>
                </template>
                <template v-else-if="viewOf(group.id).status === 'queued'">暂存卷尚未送达，送达后只作练习。</template>
                <template v-else-if="viewOf(group.id).paper">本组无计分卷（{{ statusText(viewOf(group.id).status) }}）。</template>
                <template v-else>本组没有交卷，失去本次计分机会。</template>
              </div>
            </article>
          </div>

          <p class="quiz-rules" data-testid="quiz-rules">
            规则：揭晓前送达的首份卷每组只计一次分；揭晓后收到的卷只作练习，重试交卷不重复计分。
            乙组断网时交卷进入暂存箱，回线送达；换题后晚到的交卷记录仍归原题，按题目编号在下方总账归档。
          </p>
        </section>
      </div>

      <!-- 揭晓结果 -->
      <section v-if="question.phase === 'revealed'" class="reveal-banner" data-testid="revealed-banner" aria-live="polite">
        <div class="reveal-answer">
          <span class="reveal-kicker">峰值揭晓 · {{ runLabel(question.runId) }}</span>
          <h3 data-testid="peak-answer">
            本题峰值：{{ question.answerText }}
            <small v-if="question.answerExact !== undefined">（曲线最高 {{ question.answerExact.toFixed(2) }} L/s，出现于 {{ question.answerAtMinute }} 分钟读尺点）</small>
          </h3>
          <p>{{ question.revealedAt ? '揭晓时间 ' + rowTime(question.revealedAt) + '。' : '' }} 揭晓后提交与重试均记为练习，不重复计分。</p>
        </div>
        <dl class="scoreboard">
          <div v-for="group in GROUPS" :key="group.id" class="score-cell" :data-testid="'scoreboard-' + group.id">
            <dt>{{ group.label }}</dt>
            <dd>
              <strong v-if="viewOf(group.id).status === 'scored' && viewOf(group.id).paper">
                {{ viewOf(group.id).paper!.score }}<small> 分</small>
              </strong>
              <strong v-else class="score-miss">未计分</strong>
              <small>{{ viewOf(group.id).text }}</small>
            </dd>
          </div>
        </dl>
      </section>

      <!-- 交卷记录总账 -->
      <section class="quiz-ledger" aria-labelledby="ledger-heading">
        <div class="ledger-head">
          <h3 id="ledger-heading">③ 交卷记录总账（按原题归档）</h3>
          <label class="ledger-filter"><input v-model="onlyCurrent" type="checkbox" data-testid="ledger-filter-current" />只看本题</label>
        </div>
        <div v-if="!ledgerRows.length" class="empty">还没有交卷记录。甲组可直接交卷；乙组需在在线状态交卷，断网时先暂存。</div>
        <div v-else class="table-scroll">
          <table aria-label="峰值竞猜交卷记录">
            <thead>
              <tr><th scope="col">归属题目</th><th scope="col">组别</th><th scope="col">猜测峰值</th><th scope="col">提交时刻</th><th scope="col">送达时刻</th><th scope="col">状态</th><th scope="col">计分</th><th scope="col">操作</th></tr>
            </thead>
            <tbody>
              <tr
                v-for="row in ledgerRows"
                :key="row.id"
                data-testid="submission-row"
                :data-question-id="row.questionId"
                :data-group="row.group"
                :data-status="row.status"
              >
                <th scope="row">
                  {{ runLabel(row.questionId) }}
                  <small class="row-qid">原题 {{ row.questionId.slice(0, 8) }}</small>
                </th>
                <td>{{ row.group === 'A' ? '甲组' : '乙组' }}</td>
                <td class="num">{{ row.guess }} L/s</td>
                <td>{{ rowTime(row.createdAt) }}</td>
                <td>{{ row.arrivedAt ? rowTime(row.arrivedAt) : '未送达' }}</td>
                <td><StatusPill :tone="rowStatusTone(row)">{{ statusText(row.status) }}</StatusPill></td>
                <td class="num">{{ row.scored ? (row.score ?? 0) + ' 分' : '—' }}</td>
                <td>
                  <AppButton
                    v-if="row.status === 'queued'"
                    class="small-button"
                    :data-testid="'deliver-' + row.id"
                    @click="deliver(row)"
                  >送达该卷</AppButton>
                  <span v-else class="muted">已归档</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <!-- 投影模式：一块投影对两组，揭晓前同样不显示峰值 -->
    <div v-if="projector && question" class="projector-layer" data-testid="projector-overlay" role="dialog" aria-modal="true" aria-label="课堂投影">
      <div class="projector-sheet">
        <div class="projector-top">
          <span class="projector-brand">渠尺课堂 · 峰值竞猜投影</span>
          <AppButton secondary data-testid="projector-close" @click="projector = false">退出投影</AppButton>
        </div>
        <p class="projector-q">{{ runLabel(question.runId) }} · 两组共看一块投影</p>
        <div class="projector-answer" :class="{ revealed: question.phase === 'revealed' }" data-testid="projector-answer">
          <template v-if="question.phase === 'revealed'">
            <span>峰值答案</span>
            <strong>{{ question.answerText }}</strong>
            <small v-if="question.answerExact !== undefined">曲线最高 {{ question.answerExact.toFixed(2) }} L/s · {{ question.answerAtMinute }} 分钟</small>
          </template>
          <template v-else>
            <span>本题峰值</span>
            <strong class="projector-mask">待揭晓</strong>
            <small>讲师定下揭晓时机后公布；揭晓前演算历史同样保密</small>
          </template>
        </div>
        <div class="projector-groups">
          <div v-for="group in GROUPS" :key="group.id" class="projector-group" :data-testid="'projector-group-' + group.id">
            <h4>{{ group.label }}</h4>
            <StatusPill :tone="viewOf(group.id).tone">{{ viewOf(group.id).text }}</StatusPill>
          </div>
        </div>
        <p class="projector-foot">揭晓后收到的卷只作练习 · 重试不重复计分 · 换题后晚到记录仍归原题</p>
      </div>
    </div>
  </section>
</template>
