import type { Field, Item } from '../core/types'

export const fields: Field[] = [
  {key: 'minute', label: '从开闸起经过', type: 'number', unit: '分钟', min: 0, max: 240, step: 0.1},
  {key: 'stage', label: '尺上水面高度', type: 'number', unit: 'mm', min: 0, max: 500, step: 0.1},
  {key: 'flag', label: '观测质量', type: 'select', options: ['有效', '波动待复测']},
]

export const seedRecords: Item[] = [
  {id: 'M00', name: '开渠前清尺', group: '起始读数', values: {minute: 0, stage: 94, flag: '有效'}, note: '开闸前水面略低于矩形板口。'},
  {id: 'M02', name: '起流二分', group: '缓升段', values: {minute: 2, stage: 108, flag: '有效'}, note: '微小溢流已开始。'},
  {id: 'M04', name: '读尺四分', group: '缓升段', values: {minute: 4, stage: 131, flag: '有效'}, note: '两次眼平复读取中值。'},
  {id: 'M06', name: '平稳六分', group: '平台段', values: {minute: 6, stage: 140, flag: '有效'}, note: '用刻尺读到整毫米。'},
  {id: 'M08', name: '峰值八分', group: '平台段', values: {minute: 8, stage: 149, flag: '有效'}, note: '切换供水档后稳定读数。'},
  {id: 'M10', name: '回落十分', group: '回落段', values: {minute: 10, stage: 137, flag: '有效'}, note: '踏板区没有溅水影响视线。'},
  {id: 'M15', name: '补读十五分', group: '回落段', values: {minute: 15, stage: 124, flag: '有效'}, note: '换记录纸后补读，与上一点间隔 5 分钟。'},
  {id: 'M17', name: '停泵前末读', group: '回落段', values: {minute: 17, stage: 118, flag: '波动待复测'}, note: '静测管出现气泡，待复测。'},
]
