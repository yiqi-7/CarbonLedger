import { describe, expect, it } from 'vitest'
import {
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_TWIPS,
  MIN_COLUMN_WIDTH,
  displayWidth,
  fitColumnWidths,
  fitTwipsWidths,
  wrappedLineCount,
} from './column-fit'

/** Word：A4 纵向、左右 2cm 页边距下的正文宽度（twips）。 */
const CONTENT_WIDTH = 9638

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

describe('displayWidth', () => {
  it('counts half-width text as one column per character', () => {
    expect(displayWidth('')).toBe(0)
    expect(displayWidth('ABC 123')).toBe(7)
    expect(displayWidth('CO₂')).toBe(3) // 下标 ₂ 是半角
    expect(displayWidth('0.000')).toBe(5)
  })

  it('counts CJK, full-width punctuation and CJK units as two columns', () => {
    expect(displayWidth('中文')).toBe(4)
    expect(displayWidth('（元）')).toBe(6)
    expect(displayWidth('㎡')).toBe(2)
    expect(displayWidth('tCO₂e/㎡')).toBe(8) // 6 个半角 + ㎡ 占 2 列
  })
})

describe('fitColumnWidths', () => {
  it('sizes each column from the widest of header and cells', () => {
    const widths = fitColumnWidths(['材料名称', '碳排放量'], [['钢', '1.250'], ['钢筋混凝土', '12.000']])
    expect(widths).toEqual([displayWidth('钢筋混凝土') + 1, displayWidth('碳排放量') + 1])
    expect(widths).toEqual([11, 9])
  })

  it('clamps narrow and long columns to [min, max]', () => {
    const widths = fitColumnWidths(['极短', 'x'], [['y', '很'.repeat(60)]])
    expect(widths[0]).toBe(MIN_COLUMN_WIDTH)
    expect(widths[1]).toBe(MAX_COLUMN_WIDTH)
  })

  it('honours custom limits and padding, and stringifies numeric cells', () => {
    expect(fitColumnWidths(['ab'], [[1.25]], { min: 4, max: 6, padding: 0 })).toEqual([4])
    expect(fitColumnWidths(['abcdefgh'], [[]])).toEqual([9])
  })

  it('returns one width per column for empty tables and ragged rows', () => {
    expect(fitColumnWidths([], [])).toEqual([])
    expect(fitColumnWidths(['a', 'b', 'c'], [['1']])).toEqual([MIN_COLUMN_WIDTH, MIN_COLUMN_WIDTH, MIN_COLUMN_WIDTH])
  })
})

describe('wrappedLineCount', () => {
  it('estimates how many lines a cell needs at a given width', () => {
    expect(wrappedLineCount('', 10)).toBe(1)
    expect(wrappedLineCount('12345', 5)).toBe(1)
    expect(wrappedLineCount('123456', 5)).toBe(2)
    expect(wrappedLineCount('中文中文', 4)).toBe(2)
    expect(wrappedLineCount('a\nbb', 10)).toBe(2)
  })

  it('never divides by zero', () => {
    expect(wrappedLineCount('abc', 0)).toBe(3)
  })
})

describe('fitTwipsWidths', () => {
  it('keeps widths that already fill the content width', () => {
    const widths = [1900, 900, 1000, 950, 1050, 800, 800, 800, 700, 738]
    expect(sum(widths)).toBe(CONTENT_WIDTH)
    expect(fitTwipsWidths(widths, widths.length, CONTENT_WIDTH)).toEqual(widths)
  })

  it('compresses an over-wide table into the content width, keeping proportions', () => {
    const widths = [1500, 1500, 1500, 1500, 1500, 700, 700, 700, 700, 700]
    const fitted = fitTwipsWidths(widths, widths.length, CONTENT_WIDTH)
    expect(sum(fitted)).toBe(CONTENT_WIDTH)
    expect(fitted.every(width => width < 1500 && width >= MIN_COLUMN_TWIPS)).toBe(true)
    expect(fitted[0]).toBeGreaterThan(fitted[5])
  })

  it('expands an under-wide table to fill the page width', () => {
    const fitted = fitTwipsWidths([1000, 2000], 2, CONTENT_WIDTH)
    expect(sum(fitted)).toBe(CONTENT_WIDTH)
    expect(fitted[1]).toBeGreaterThan(fitted[0] * 1.9)
  })

  it('never overflows when the minimum width would push the total past the page', () => {
    // 1 个超宽列 + 9 个极窄列：若只是“先抬到最小宽度、余量丢给最后一列”，总宽会溢出
    const fitted = fitTwipsWidths([20000, 1, 1, 1, 1, 1, 1, 1, 1, 1], 10, CONTENT_WIDTH)
    expect(sum(fitted)).toBe(CONTENT_WIDTH)
    expect(Math.min(...fitted.slice(1))).toBe(MIN_COLUMN_TWIPS)
  })

  it('keeps the total exact for many columns and fills missing widths evenly', () => {
    const fitted = fitTwipsWidths([100], 3, CONTENT_WIDTH)
    expect(fitted).toHaveLength(3)
    expect(sum(fitted)).toBe(CONTENT_WIDTH)

    const many = fitTwipsWidths(Array.from({ length: 40 }, () => 100), 40, CONTENT_WIDTH)
    expect(sum(many)).toBe(CONTENT_WIDTH)
    expect(Math.min(...many)).toBeGreaterThanOrEqual(1)
  })

  it('handles degenerate input', () => {
    expect(fitTwipsWidths([], 0, CONTENT_WIDTH)).toEqual([])
    expect(sum(fitTwipsWidths([0, 0], 2, CONTENT_WIDTH))).toBe(CONTENT_WIDTH)
  })
})