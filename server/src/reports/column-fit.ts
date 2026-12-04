/**
 * 报表排版共用的小工具：字符显示宽度、Excel 列宽自适应、Word 表格列宽缩放。
 *
 * 两种导出格式的宽度单位不同——Excel 列宽以“默认字体的字符数”为单位，Word 表格列宽以
 * twips（1/1440 英寸）为单位、可用宽度取决于页面与页边距。这里只放纯函数，方便单测，
 * 也方便两个渲染器共用同一套“中文按两个字符宽”的估算口径。
 */

/** Excel 列宽下限：低于 8 个字符宽时表头会被挤成竖排。 */
export const MIN_COLUMN_WIDTH = 8
/** Excel 列宽上限：超过 42 个字符宽后单列过宽，宽表须横向滚动才能与表头对齐。 */
export const MAX_COLUMN_WIDTH = 42
/** 单元格左右内边距预留的字符数（含边框），估算换行行数时同样扣除。 */
export const CELL_PADDING = 1
/** Word 表格列宽下限（twips，约 0.56cm）：再窄数字就会逐字换行。 */
export const MIN_COLUMN_TWIPS = 320

/**
 * 按东亚宽度（East Asian Width）为 Wide/Fullwidth 的区间近似：中日韩文字、假名、
 * 谚文、全角标点与全角 ASCII 都按 2 个字符宽计算。
 */
const WIDE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x115f], // 谚文字母
  [0x2e80, 0x303e], // 中日韩部首、符号与标点（含“·”“—”等）
  [0x3041, 0x33ff], // 假名、注音、CJK 兼容字符（含“㎡”）
  [0x3400, 0x4dbf], // CJK 扩展 A
  [0x4e00, 0x9fff], // CJK 统一汉字
  [0xa000, 0xa4cf], // 彝文
  [0xac00, 0xd7a3], // 谚文音节
  [0xf900, 0xfaff], // CJK 兼容汉字
  [0xfe30, 0xfe6f], // CJK 兼容形式
  [0xff00, 0xff60], // 全角 ASCII
  [0xffe0, 0xffe6], // 全角符号
  [0x1f300, 0x1f64f], // 表情符号
  [0x1f900, 0x1f9ff], // 补充表情符号
  [0x20000, 0x3fffd], // CJK 扩展 B 及以后
]

function isWide(codePoint: number): boolean {
  return WIDE_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end)
}

/** 估算文本在等宽字体下的显示宽度：全角字符记 2，其余记 1。 */
export function displayWidth(text: string): number {
  let width = 0
  for (const char of text) width += isWide(char.codePointAt(0) ?? 0) ? 2 : 1
  return width
}

function cellText(value: unknown): string {
  return value == null ? '' : String(value)
}

/**
 * 按“表头 + 所有数据行”中该列内容的最大显示宽度估算列宽（含内边距），
 * 并夹在 [min, max] 之间；列数取表头与数据行的最大长度。
 */
export function fitColumnWidths(
  header: readonly unknown[],
  rows: readonly (readonly unknown[])[],
  limits: { min?: number; max?: number; padding?: number } = {},
): number[] {
  const padding = limits.padding ?? CELL_PADDING
  const min = Math.max(1, limits.min ?? MIN_COLUMN_WIDTH)
  const max = Math.max(min, limits.max ?? MAX_COLUMN_WIDTH)
  const columns = [header.length, ...rows.map(row => row.length)].reduce((widest, size) => Math.max(widest, size), 0)
  return Array.from({ length: columns }, (_, column) => {
    let widest = 0
    for (const row of [header, ...rows]) widest = Math.max(widest, displayWidth(cellText(row[column])))
    return Math.min(max, Math.max(min, widest + padding))
  })
}

/** 估算文本在给定字符宽度（可用宽度，不含内边距）下换行后占用的行数。 */
export function wrappedLineCount(text: string, availableWidth: number): number {
  const available = Math.max(1, Math.floor(availableWidth))
  return text.split(/\r?\n/).reduce((lines, segment) => {
    const width = displayWidth(segment)
    return lines + Math.max(1, Math.ceil(width / available))
  }, 0)
}

/**
 * 把 Word 表格的相对列宽按比例缩放到正文宽度 contentWidth：
 * - 总和等于正文宽度时原样返回（报告的表格都按正文宽度设计）；
 * - 超过正文宽度时按比例压缩（Word 不再二次缩放，避免字被挤压/表格越界）；
 * - 不足正文宽度时按比例撑满；
 * - 每列不低于 MIN_COLUMN_TWIPS（列多到放不下时自动降低下限），
 *   且下限吃掉的比例只从“高于下限”的列里等比回收，保证总和恰好等于正文宽度。
 */
export function fitTwipsWidths(widths: readonly number[], columns: number, contentWidth: number): number[] {
  if (columns <= 0 || contentWidth <= 0) return []
  const even = contentWidth / columns
  const base = Array.from({ length: columns }, (_, index) => {
    const width = widths[index]
    return typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : even
  })
  const total = base.reduce((sum, width) => sum + width, 0)
  const floor = Math.min(MIN_COLUMN_TWIPS, Math.floor(even))
  const sizes = base.map(width => Math.max(floor, width * contentWidth / total))

  const overflow = sizes.reduce((sum, size) => sum + size, 0) - contentWidth
  if (overflow > 0) {
    const slack = sizes.reduce((sum, size) => sum + Math.max(0, size - floor), 0)
    if (slack > 0) {
      const ratio = Math.min(1, overflow / slack)
      for (let index = 0; index < columns; index += 1) {
        sizes[index] -= Math.max(0, sizes[index] - floor) * ratio
      }
    }
  }

  // 取整后把舍入误差按小数部分从大到小补回，总和与正文宽度分毫不差。
  const result = sizes.map(size => Math.floor(size))
  let remainder = contentWidth - result.reduce((sum, size) => sum + size, 0)
  const order = sizes
    .map((size, index) => ({ index, fraction: size - Math.floor(size) }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index)
  for (let cursor = 0; remainder > 0; cursor += 1, remainder -= 1) {
    result[order[cursor % columns].index] += 1
  }
  return result
}