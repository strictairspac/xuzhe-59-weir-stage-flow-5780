import type { Field, Scenario } from '../core/types'

export const controls: Field[] = [
  {key: 'shape', label: '率定堰板', type: 'select', options: ['矩形堰', '90° 三角堰']},
  {key: 'zero', label: '堰口零线', type: 'number', unit: 'mm', min: 0, max: 500, step: 0.1},
  {key: 'coefficient', label: '率定系数 K（流量输出 m³/s）', type: 'number', min: 0.01, max: 8, step: 0.01},
  {key: 'error', label: '水头读尺误差', type: 'number', unit: 'mm', min: 0, max: 20, step: 0.1},
  {key: 'calibrated', label: '率定水头上限', type: 'number', unit: 'mm', min: 5, max: 250, step: 1},
  {key: 'maxGap', label: '允许积分的采样间隔', type: 'number', unit: '分钟', min: 0.1, max: 30, step: 0.1},
]

export const scenarios: Scenario[] = [
  {name: '矩形板常规读尺', description: '台架系数 0.60，允许最多 5 分钟间隔。', values: {shape: '矩形堰', zero: 95, coefficient: 0.6, error: 2, calibrated: 80, maxGap: 5}},
  {name: '三角板小流量对照', description: '保持水位序列不变，仅作为同水头换算演示，采用三角板对应率定系数。', values: {shape: '90° 三角堰', zero: 100, coefficient: 1.4, error: 2, calibrated: 60, maxGap: 5}},
  {name: '紧采样审核', description: '只累计间隔不超过 3 分钟的矩形板读数。', values: {shape: '矩形堰', zero: 95, coefficient: 0.6, error: 2, calibrated: 80, maxGap: 3}},
]
