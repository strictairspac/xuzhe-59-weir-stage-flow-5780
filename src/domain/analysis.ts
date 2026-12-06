import type { Item, Parameters, Result } from '../core/types'

const number = (value: string | number | undefined, fallback: number, min: number, max: number) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback
}
const format = (value: number) => value.toFixed(1)

export function evaluate(items: Item[], parameters: Parameters): Result {
  const zero = number(parameters.zero, 95, 0, 3000)
  const exponent = parameters.shape === '90° 三角堰' ? 2.5 : 1.5
  const coefficient = number(parameters.coefficient, 0.6, 0.01, 8)
  const error = number(parameters.error, 2, 0, 20)
  const upperHead = number(parameters.calibrated, 80, 5, 250)
  const maxGap = number(parameters.maxGap, 5, 0.1, 30)
  const observations = items.map(item => ({
    item,
    minute: number(item.values.minute, 0, 0, 240),
    head: Math.max(0, number(item.values.stage, 0, 0, 500) - zero),
  })).sort((a, b) => a.minute - b.minute)
  const counts = new Map<number, number>()
  for (const row of observations) counts.set(row.minute, (counts.get(row.minute) ?? 0) + 1)

  const flow = (head: number) => coefficient * (Math.max(0, head) / 1000) ** exponent * 1000
  const evaluated = observations.map(row => {
    const duplicate = (counts.get(row.minute) ?? 0) > 1
    const reason = duplicate ? '同分钟多次读数，须确定有效读数' : row.item.values.flag !== '有效' ? '水面波动待复测' : row.head + error > upperHead ? '水头误差上缘超出率定区间' : ''
    return {...row, reason, flow: flow(row.head), low: flow(row.head - error), high: flow(row.head + error)}
  })

  let volume = 0
  let lowVolume = 0
  let highVolume = 0
  let sections = 0
  let omitted = 0
  const findings = evaluated.map((row, index) => {
    const previous = evaluated[index - 1]
    const gap = previous ? row.minute - previous.minute : 0
    const include = previous && !previous.reason && !row.reason && gap > 0 && gap <= maxGap
    let segment = '作为起点。'
    if (include) {
      const averageSeconds = gap * 30
      const liters = averageSeconds * (previous.flow + row.flow)
      volume += liters
      lowVolume += averageSeconds * (previous.low + row.low)
      highVolume += averageSeconds * (previous.high + row.high)
      sections += 1
      segment = `此段 ${format(liters)} L。`
    } else if (previous) {
      omitted += 1
      segment = gap > maxGap ? `间隔超出 ${maxGap} 分钟，此段跳过。` : '端点有待复测读数，此段跳过。'
    }
    return {
      id: row.item.id,
      title: row.item.name,
      value: row.reason ? '须复核' : `${format(row.flow)} L/s`,
      detail: `${row.minute} 分钟 · 水头 ${format(row.head)} mm。 ${row.reason || `瞬时范围 ${format(row.low)}–${format(row.high)} L/s。`} ${segment}`,
      tone: row.reason || previous && !include ? 'warn' as const : 'good' as const,
    }
  })

  return {
    headline: !items.length ? '请先登记水面读数' : sections ? `累计过水 ${format(volume)} L` : '没有可累计的有效读尺区段',
    summary: `按 ${exponent === 1.5 ? '矩形堰' : '三角堰'}率定公式累计 ${sections} 段，跳过 ${omitted} 段。最高水头阈值应用于含读尺误差的上缘。`,
    metrics: [
      {label: '累计体积范围', value: `${format(lowVolume)}–${format(highVolume)} L`, detail: `按水头 ±${error} mm 在每点传播`},
      {label: '有效积分', value: `${sections} 段`, detail: '只连接前后相邻的有效读数'},
      {label: '峰值流量', value: `${format(Math.max(0, ...evaluated.filter(row => !row.reason).map(row => row.flow)))} L/s`, detail: '仅比较处于率定范围内的读数'},
    ],
    findings,
    plot: {
      title: '各时点流量与误差上界',
      unit: 'L/s',
      variant: 'range',
      marks: evaluated.filter(row => !row.reason).map(row => ({label: `${row.minute} 分`, value: Number(row.flow.toFixed(2)), limit: Number(row.high.toFixed(2)), group: row.item.name})),
    },
  }
}
