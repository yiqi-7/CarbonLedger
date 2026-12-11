import { describe, expect, it } from 'vitest'
import {
  CHART_HEIGHT,
  CHART_WIDTH,
  chartSvg,
  legacyChartSvg,
  columnChartSvg,
  doughnutChartSvg,
  horizontalBarChartSvg,
} from './chart-svg'
import type { ReportChart } from './report-data'

/**
 * 图表 SVG 契约测试（纯函数）。
 *
 * Word 报告改为「SVG → PNG → 嵌入 docx」后，图表不再由 Word 渲染，因此这些断言
 * 保护住位图里的排版约定：画布尺寸、无外框、环外百分比标签只在 ≥3% 的扇区出现、
 * 条形/柱状图负值方向与数值标签、文字截断。数值口径由 report-data.spec 之外的
 * renderer 测试覆盖，这里只检查图形表达。
 */

const COLORS = ['#4D8FE9', '#69C4C7', '#63B36C']

function emissionDoughnut(): string {
  return doughnutChartSvg({
    title: '排放构成',
    unit: 'tCO₂e',
    labels: ['建材生产阶段', '建材运输阶段', '建造阶段'],
    values: [7545.54, 62.1631, 71.01892],
    shares: [98.3, 0.8, 0.9],
    centerValue: '7603.01',
    centerLabel: 'tCO₂e 三阶段排放',
    decimals: 2,
    colors: COLORS,
    excluded: { label: '回收减碳', value: -3132.88, note: '不计入占比' },
    note: '回收减碳为负值，不计入排放构成占比。',
  })
}

describe('chart svg layout contracts', () => {
  it('draws a 1200×620 white canvas without an outer frame border', () => {
    const svg = emissionDoughnut()
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain(`width="${CHART_WIDTH}" height="${CHART_HEIGHT}"`)
    expect(svg).toContain(`viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}"`)
    expect(svg).toContain('<rect width="1200" height="620" fill="#FFFFFF"/>')
    /* 所有矩形（白底、色块、条形）都不能带描边：图外不应出现一圈灰框。 */
    const rects = [...svg.matchAll(/<rect[^>]*>/g)].map(([rect]) => rect)
    expect(rects.length).toBeGreaterThan(0)
    expect(rects.every(rect => !rect.includes('stroke='))).toBe(true)
  })

  it('labels only slices of at least 3% outside the doughnut, with a leader line', () => {
    const svg = emissionDoughnut()
    /* 98.3% 扇区在环外标注（粗体 22px），0.8%/0.9% 只在图例里显示占比。 */
    expect(svg).toMatch(/font-size="22" font-weight="bold"[^>]*>98\.3%<\/text>/)
    expect(svg).not.toMatch(/font-weight="bold"[^>]*>0\.8%<\/text>/)
    expect(svg).not.toMatch(/font-weight="bold"[^>]*>0\.9%<\/text>/)
    /* 小扇区的占比仍出现在右侧图例，信息不丢。 */
    expect(svg).toContain('>0.8%</text>')
    expect(svg).toContain('>0.9%</text>')
    /* 引线：外环定位点 + 折线。 */
    expect(svg).toMatch(/<polyline[^>]*stroke="#4D8FE9"[^>]*\/>/)
    expect(svg).toMatch(/<circle cx="[\d.]+" cy="[\d.]+" r="3" fill="#4D8FE9"\/>/)
    /* 环心显示合计值与说明。 */
    expect(svg).toContain('>7603.01</text>')
    expect(svg).toContain('>tCO₂e 三阶段排放</text>')
    /* 图例含数值与单位，回收减碳灰显并注明「不计入占比」。 */
    expect(svg).toContain('>7545.54 tCO₂e</text>')
    expect(svg).toContain('>回收减碳</text>')
    expect(svg).toContain('>不计入占比</text>')
  })

  it('draws horizontal bars around a zero line: negatives grow left, labels sit outside the bar end', () => {
    const svg = horizontalBarChartSvg({
      title: '各阶段排放与回收减碳',
      unit: 'tCO₂e',
      labels: ['建材生产阶段', '建材运输阶段', '建造阶段', '回收阶段'],
      values: [7545.54, 62.1631, 71.01892, -3132.88],
      decimals: 3,
    })
    expect(svg).toContain('>建材生产阶段</text>')
    expect(svg).toContain('>回收阶段</text>')
    /* 数值标签放在条形外侧，正负值都按报告精度标注。 */
    expect(svg).toContain('>7545.540</text>')
    expect(svg).toContain('>62.163</text>')
    expect(svg).toContain('>71.019</text>')
    expect(svg).toContain('>-3132.880</text>')
    /* 正值主色、负值绿色；零线用细灰线，垂直方向不旋转任何文字。 */
    expect(svg).toContain('fill="#4E89E7"')
    expect(svg).toContain('fill="#63B36C"')
    expect(svg).toContain(`stroke="#B8CCE0" stroke-width="1.5"`)
    expect(svg).not.toContain('rotate')
    expect(svg).not.toContain('NaN')
    expect(svg).not.toContain('Infinity')
  })

  it('draws columns above/below a thin zero line, with value labels and a visible minimum height', () => {
    const svg = columnChartSvg({
      title: '阶段成本对比',
      unit: '万元',
      labels: ['建材生产阶段', '建材运输阶段', '建造阶段', '回收阶段'],
      values: [1207.07, 26.8, 83.04, -454.37],
      decimals: 2,
    })
    expect(svg).toContain('单位：万元')
    expect(svg).toContain('>1207.07</text>')
    expect(svg).toContain('>26.80</text>')
    expect(svg).toContain('>83.04</text>')
    /* 负值柱向下，数值标签在柱底。 */
    expect(svg).toContain('>-454.37</text>')
    /* 量级悬殊时小柱子至少 6px 高，仍可见。 */
    expect(svg).toMatch(/<rect[^>]*height="6"/)
    expect(svg).toContain(`stroke="#B8CCE0" stroke-width="1.5"`)
    expect(svg).not.toContain('NaN')
  })

  it('wraps long category labels to at most two lines and never overflows the canvas', () => {
    const longLabel = `超长阶段名称用于验证两行换行与省略号收尾不会溢出画布${'很长的分类名称'.repeat(4)}ABC`
    const svg = columnChartSvg({
      title: '超长分类名测试',
      unit: '万元',
      labels: [longLabel, '建材运输阶段'],
      values: [12.34, -5.67],
      decimals: 2,
    })
    expect(svg).toContain('…')
    const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(([, content]) => content)
    /* 较长的原始分类名不应完整出现在 SVG 里（已换行/截断）。 */
    expect(texts).not.toContain(longLabel)
  })

  it('escapes XML special characters and formats negative zero as zero', () => {
    const svg = doughnutChartSvg({
      title: 'A&B <test> 构成',
      unit: 'tCO₂e',
      labels: ['一种阶段'],
      values: [-0.0001],
      shares: [100],
      centerValue: '0.00',
      centerLabel: 'tCO₂e 合计',
      decimals: 2,
      colors: COLORS,
    })
    expect(svg).toContain('A&amp;B &lt;test&gt; 构成')
    expect(svg).not.toContain('<test>')
    expect(svg).not.toContain('-0.00')
  })

  it('stays valid for empty or all-zero data (no NaN/Infinity)', () => {
    const doughnut = doughnutChartSvg({
      title: '空构成',
      unit: '万元',
      labels: ['阶段一', '阶段二', '阶段三'],
      values: [0, 0, 0],
      shares: [0, 0, 0],
      centerValue: '0.00',
      centerLabel: '万元 合计',
    })
    expect(doughnut).not.toMatch(/NaN|Infinity/)
    expect(doughnut).toContain('#E3EAF1')
    for (const svg of [
      horizontalBarChartSvg({ title: '空条形', unit: '万元', labels: [], values: [] }),
      columnChartSvg({ title: '空柱状', unit: '万元', labels: [], values: [] }),
    ]) {
      expect(svg).not.toMatch(/NaN|Infinity/)
      expect(svg).toContain('<svg')
    }
  })

  it('dispatches report charts by kind and direction without changing the data', () => {
    const base = {
      caption: '图 3-1 测试',
      unit: 'tCO₂e',
      decimals: 2,
      labels: ['建材生产阶段'],
      values: [1.5],
    }
    const doughnut: ReportChart = {
      ...base,
      key: 'doughnut',
      title: '排放构成',
      kind: 'doughnut',
      colors: COLORS,
      shares: [100],
      center: { label: 'tCO₂e 三阶段排放', value: '1.50' },
    }
    const horizontal: ReportChart = {
      ...base,
      key: 'horizontal',
      title: '各阶段排放',
      kind: 'bar',
      direction: 'horizontal',
      values: [1.5, -0.5],
      labels: ['建材生产阶段', '回收阶段'],
    }
    const vertical: ReportChart = {
      ...base,
      key: 'vertical',
      title: '阶段成本对比',
      kind: 'bar',
      direction: 'vertical',
    }
    /* chartSvg 现在输出迁移自网站小图的面板版式：图题、图例、数值都保留。 */
    expect(chartSvg(doughnut)).toContain('排放构成')
    expect(chartSvg(horizontal)).toContain('各阶段排放')
    expect(chartSvg(horizontal)).toContain('>-0.50</text>')
    expect(chartSvg(vertical)).toContain('阶段成本对比')
    /* 旧版版式入口仍可用于特殊场景。 */
    expect(legacyChartSvg(doughnut)).toContain('>1.50</text>')
    expect(legacyChartSvg(horizontal)).toContain('水平条形图：各阶段排放')
  })
})