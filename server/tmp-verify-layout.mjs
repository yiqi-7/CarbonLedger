/**
 * 临时验证脚本（跑完删除）：用 adm-zip 解包 .tmp-layout 下由渲染器生成的 docx/xlsx�? * 检�?Excel 列宽与冻结视图、Word 表格总宽�?cantSplit�? *
 * 运行：node tmp-verify-layout.mjs
 */
import AdmZip from 'adm-zip'

const CONTENT_WIDTH = 9638 // Word 正文宽度（twips�?const EXCEL_MIN = 8
const EXCEL_MAX = 42
const EXCELJS_DEFAULT_WIDTH = 9 // ExcelJS 认为的默认列宽：未写 <col> 的列按此渲染
const COVER_SHEET = '封面'

const failures = []
let checks = 0

function check(ok, message) {
  checks += 1
  if (!ok) failures.push(message)
  return ok
}

function columnIndex(letters) {
  return [...letters].reduce((value, char) => value * 26 + (char.charCodeAt(0) - 64), 0) - 1
}

/* ============================== Excel ============================== */
const xlsx = new AdmZip('.tmp-layout/report.xlsx')
const workbookXml = xlsx.readAsText('xl/workbook.xml')
const relsXml = xlsx.readAsText('xl/_rels/workbook.xml.rels')
const relTarget = new Map([...relsXml.matchAll(/<Relationship [^>]*\/>/g)].map(([tag]) => [
  /Id="([^"]*)"/.exec(tag)?.[1],
  /Target="([^"]*)"/.exec(tag)?.[1],
]))
const sheets = [...workbookXml.matchAll(/<sheet [^>]*\/>/g)].map(([tag]) => ({
  name: /name="([^"]*)"/.exec(tag)?.[1] ?? '?',
  path: `xl/${(relTarget.get(/r:id="([^"]*)"/.exec(tag)?.[1]) ?? '').replace(/^\/?xl\//, '')}`,
}))

/** 展开 <cols> �?min/max 区间；未写出的列�?ExcelJS 默认列宽补齐�?*/
function expandCols(xml) {
  const block = /<cols>([\s\S]*?)<\/cols>/.exec(xml)
  const widths = []
  if (!block) return widths
  for (const [, tag] of block[1].matchAll(/<col ([^>]*)\/>/g)) {
    const min = Number(/min="(\d+)"/.exec(tag)?.[1] ?? 0)
    const max = Number(/max="(\d+)"/.exec(tag)?.[1] ?? 0)
    const width = Number(/width="([\d.]+)"/.exec(tag)?.[1] ?? EXCELJS_DEFAULT_WIDTH)
    for (let column = min; column <= max; column += 1) widths[column - 1] = width
  }
  return widths
}

/** cellXfs 的样式号 �?对齐设置，用来核对“文本折�?+ 顶端对齐 / 数字右对齐”�?*/
function readCellXfs(stylesXml) {
  const block = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)
  if (!block) return []
  return [...block[1].matchAll(/<xf [^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map(([xf]) => {
    const alignment = /<alignment ([^>]*)\/>/.exec(xf)?.[1] ?? ''
    return {
      horizontal: /horizontal="([^"]*)"/.exec(alignment)?.[1] ?? '',
      vertical: /vertical="([^"]*)"/.exec(alignment)?.[1] ?? '',
      wrap: /wrapText="([^"]*)"/.exec(alignment)?.[1] === '1',
    }
  })
}

const styles = readCellXfs(xlsx.readAsText('xl/styles.xml'))

console.log('=== Excel ===')
for (const sheet of sheets) {
  const xml = xlsx.readAsText(sheet.path)
  const dimension = /<dimension ref="([^"]*)"/.exec(xml)?.[1] ?? 'A1'
  const lastCell = dimension.includes(':') ? dimension.split(':')[1] : dimension
  const columnCount = lastCell ? columnIndex(lastCell.replace(/\d+/g, '')) + 1 : 0
  const widths = expandCols(xml)
  for (let column = 0; column < columnCount; column += 1) {
    if (widths[column] === undefined) widths[column] = EXCELJS_DEFAULT_WIDTH
  }
  const pane = /<pane ([^>]*)\/>/.exec(xml)?.[1] ?? ''
  const frozen = /state="frozen"/.test(pane) ? Number(/ySplit="(\d+)"/.exec(pane)?.[1] ?? 0) : 0

  let wrapped = 0
  let rightAlignedNumbers = 0
  let badWrap = 0
  let badNumberAlign = 0
  let wrappedNumbers = 0
  const merges = [...(xml.match(/<mergeCells[\s\S]*?<\/mergeCells>/) ?? [''])[0].matchAll(/ref="([A-Z]+\d+:[A-Z]+\d+)"/g)]
    .map(([, ref]) => ref)
  const merged = new Set()
  for (const ref of merges) {
    const [from, to] = ref.split(':')
    const fromColumn = columnIndex(from.replace(/\d+/g, ''))
    const toColumn = columnIndex(to.replace(/\d+/g, ''))
    const fromRow = Number(from.replace(/[A-Z]+/g, ''))
    const toRow = Number(to.replace(/[A-Z]+/g, ''))
    for (let row = fromRow; row <= toRow; row += 1) {
      for (let column = fromColumn; column <= toColumn; column += 1) merged.add(`${row}:${column}`)
    }
  }

  for (const [, letters, rowText, attributes, body] of xml.matchAll(
    /<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
  )) {
    const row = Number(rowText)
    if (row < 3 || merged.has(`${row}:${columnIndex(letters)}`)) continue
    const styleId = /s="(\d+)"/.exec(attributes)?.[1]
    if (styleId === undefined) continue
    const style = styles[Number(styleId)] ?? {}
    const isString = /t="s"/.test(attributes) || /t="inlineStr"/.test(attributes)
    const isNumber = !isString && /<v>-?[\d.eE+-]+<\/v>/.test(body ?? '')
    if (style.wrap) {
      wrapped += 1
      if (style.vertical !== 'top') badWrap += 1
    }
    if (isNumber) {
      if (style.wrap) wrappedNumbers += 1
      if (style.horizontal === 'right') rightAlignedNumbers += 1
      else badNumberAlign += 1
    }
  }

  console.log(
    `  ${sheet.name.padEnd(12, ' ')} �?${String(columnCount).padStart(2)} 冻结ySplit=${frozen} 列宽=${widths.join(',')}`,
  )
  check(widths.length > 0, `[xlsx] ${sheet.name}: 未生�?<cols> 列宽`)
  check(
    widths.every(width => width >= EXCEL_MIN - 0.01 && width <= EXCEL_MAX + 0.01),
    `[xlsx] ${sheet.name}: 列宽超出 [${EXCEL_MIN}, ${EXCEL_MAX}] �?${widths.join(', ')}`,
  )
  check(
    frozen === (sheet.name === COVER_SHEET ? 0 : 2),
    `[xlsx] ${sheet.name}: 冻结视图 ySplit=${frozen}（期�?${sheet.name === COVER_SHEET ? 0 : 2}）`,
  )
  if (sheet.name !== COVER_SHEET && sheet.name !== KV_SHEET) {
    check(wrapped > 0, `[xlsx] ${sheet.name}: 没有折行对齐的文本单元格`)
    check(rightAlignedNumbers > 0, `[xlsx] ${sheet.name}: 没有右对齐的数值单元格`)
  }
  check(badWrap === 0, `[xlsx] ${sheet.name}: ${badWrap} 个折行单元格未设�?vertical=top`)
  check(badNumberAlign === 0, `[xlsx] ${sheet.name}: ${badNumberAlign} 个数值单元格未右对齐`)
  check(wrappedNumbers === 0, `[xlsx] ${sheet.name}: ${wrappedNumbers} 个数值单元格被设置为折行`)
}

/* ============================== Word ============================== */
const docx = new AdmZip('.tmp-layout/report.docx')
const document = docx.readAsText('word/document.xml')
const tables = [...document.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map(([table]) => table)

console.log('\n=== Word ===')
tables.forEach((table, index) => {
  const grid = [...table.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map(([, width]) => Number(width))
  const gridSum = grid.reduce((total, width) => total + width, 0)
  const tblW = Number(/<w:tblW w:w="(\d+)"/.exec(table)?.[1] ?? 0)
  const rows = [...table.matchAll(/<w:tr>/g)].length
  const cantSplit = [...table.matchAll(/<w:cantSplit\/>/g)].length
  const headerRows = [...table.matchAll(/<w:tblHeader\/>/g)].length
  const firstRow = /<w:tr>([\s\S]*?)<\/w:tr>/.exec(table)?.[1] ?? ''
  const cellSum = [...firstRow.matchAll(/<w:tcW w:w="(\d+)"/g)]
    .reduce((total, [, width]) => total + Number(width), 0)
  const rightAligned = (table.match(/<w:jc w:val="right"\/>/g) ?? []).length

  console.log(
    `  �?${index + 1}: �?${String(grid.length).padStart(2)} grid合计=${gridSum} tcW合计=${cellSum} tblW=${tblW} �?${String(rows).padStart(2)} cantSplit=${cantSplit} 表头�?${headerRows} 右对�?${rightAligned}`,
  )
  check(grid.length > 0, `[docx] �?${index + 1}: 缺少 tblGrid`)
  check(gridSum <= CONTENT_WIDTH, `[docx] �?${index + 1}: 总宽 ${gridSum} 超过正文宽度 ${CONTENT_WIDTH}`)
  check(gridSum === CONTENT_WIDTH, `[docx] �?${index + 1}: 总宽 ${gridSum} 未撑满正文宽�?${CONTENT_WIDTH}`)
  check(tblW === gridSum, `[docx] �?${index + 1}: tblW=${tblW} �?gridCol 合计 ${gridSum} 不一致`)
  check(cellSum === gridSum, `[docx] �?${index + 1}: 首行 tcW 合计 ${cellSum} �?gridCol 合计 ${gridSum} 不一致`)
  check(cantSplit === rows, `[docx] �?${index + 1}: ${rows} 行中只有 ${cantSplit} 行带 cantSplit`)
  check(headerRows === 1, `[docx] �?${index + 1}: 表头行标记数�?${headerRows} �?1`)
  if (grid.length >= 9) check(rightAligned > 0, `[docx] �?${index + 1}: 宽表没有右对齐的数值列`)
})

check(tables.length >= 6, `[docx] 表格数量 ${tables.length} < 6`)

/* ============================== 结果 ============================== */
console.log(`\n检查项�?{checks}，失败：${failures.length}`)
for (const failure of failures) console.log(`  �?${failure}`)
if (failures.length > 0) process.exitCode = 1
else console.log('�?Excel 列宽/冻结、Word 表格总宽/cantSplit 全部通过')