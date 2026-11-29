import { describe, expect, it } from 'vitest';
import { parseQuickDesign } from '../../apps/web/src/quick-design';

describe('quick design intent', () => {
  it('converts confirmed dimensions and keeps a zero joint', () => {
    expect(parseQuickDesign('客厅 3.6×2.7 米，用 60×60 厘米瓷砖，留 0 毫米缝')).toEqual({
      roomName: '客厅', room: [3600, 2700], tile: [600, 600], jointMm: 0,
    });
  });
  it('keeps unsupplied dimensions for the existing project', () => {
    expect(parseQuickDesign('用 600×300 mm 瓷砖，留 3 mm 缝')).toMatchObject({ tile: [600, 300], jointMm: 3 });
    expect(parseQuickDesign('给现有房间排砖').room).toBeUndefined();
  });
  it('asks for clarification on unsupported or ambiguous requests', () => {
    expect(() => parseQuickDesign('3×4 的客厅')).toThrow('单位');
    expect(() => parseQuickDesign('给客厅和餐厅排砖')).toThrow('一个房间');
    expect(() => parseQuickDesign('给客厅铺人字砖')).toThrow('特殊铺法');
    expect(() => parseQuickDesign('3×4 米客厅600×600毫米瓷砖')).toThrow('逗号');
  });
});
