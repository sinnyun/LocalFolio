import { describe, expect, it } from 'vitest'
import { parseDelimited } from '../delimited.js'

describe('通用表格导入', () => {
  it('保留前导零、引号、换行和尾部空列', () => {
    const table = parseDelimited('\uFEFF编号,备注,分组\r\n001,"第一行\r\n第二行 ""引号""",', ',', 10)
    const [row] = table.rows
    expect(table.columns.map(column => column.label)).toEqual(['编号', '备注', '分组'])
    expect(table.columns.map(column => row.cells[column.id])).toEqual(['001', '第一行\r\n第二行 "引号"', ''])
    expect(row.selected).toBe(true)
  })

  it('支持 Excel 制表符粘贴，并拒绝格式错误与超行数的输入', () => {
    expect(parseDelimited('姓名\t班级\n小明\t一班', '\t', 1).rows).toHaveLength(1)
    expect(() => parseDelimited('姓名\n"小明', ',', 10)).toThrow('未闭合')
    expect(() => parseDelimited('姓名\n小明\n小红', ',', 1)).toThrow('最多支持 1 行')
  })
})
