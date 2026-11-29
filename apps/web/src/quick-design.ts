type Dimensions = readonly [number, number];

export interface QuickDesignIntent {
  readonly roomName?: string;
  readonly room?: Dimensions;
  readonly tile?: Dimensions;
  readonly jointMm?: number;
}

const measurement = String.raw`(\d+(?:\.\d+)?)\s*(毫米|厘米|米|mm|cm|m)?`;
const pair = new RegExp(measurement + String.raw`\s*[×xX*]\s*` + measurement, 'i');
const knownRoom = /客厅|餐厅|厨房|卫生间|浴室|主卧|次卧|卧室|阳台|书房|走廊|房间/;

function millimetres(value: string, unit: string | undefined): number {
  if (!unit) throw new Error('请写明尺寸单位，例如 3.6×2.7 米或 600×600 毫米。');
  const factor = /^(m|米)$/i.test(unit) ? 1000 : /^(cm|厘米)$/i.test(unit) ? 10 : 1;
  return Number((Number(value) * factor).toPrecision(12));
}

export function parseQuickDesign(text: string): QuickDesignIntent {
  if (!text.trim()) throw new Error('请描述要铺的房间和瓷砖。');
  if (/错缝|斜铺|人字|鱼骨|斜墙|不规则|L\s*[形型]|通铺|起铺|偏移|门洞|柱|排除|朝向|对齐/i.test(text)) {
    throw new Error('一句话入口目前支持矩形或已绘制的房间、砖规格和缝宽。复杂形状、门洞或特殊铺法请先在画布设置。');
  }
  const labels = new Set(text.match(/客厅|餐厅|厨房|卫生间|浴室|主卧|次卧|卧室|阳台|书房|走廊/g) ?? []);
  if (labels.size > 1) throw new Error('一句话请只指定一个房间。');
  let roomName: string | undefined;
  let room: Dimensions | undefined;
  let tile: Dimensions | undefined;
  let jointMm: number | undefined;
  for (const raw of text.split(/[，,。；;！!\n]/)) {
    const clause = raw.trim();
    if (!clause) continue;
    const roomLabel = clause.match(knownRoom)?.[0];
    if (roomLabel && roomLabel !== '房间') {
      if (roomName && roomName !== roomLabel) throw new Error('一句话请只指定一个房间。');
      roomName = roomLabel;
    }
    const dims = clause.match(pair);
    const remainder = dims ? clause.replace(pair, '') : clause;
    const joint = /缝/.test(remainder) ? remainder.match(new RegExp(measurement, 'i')) : null;
    if (dims) {
      if (remainder.match(pair)) throw new Error('请用逗号分开房间尺寸和瓷砖尺寸。');
      const isTile = /瓷砖|地砖|砖/.test(remainder.replace(/砖缝/g, ''));
      if (isTile && roomLabel) throw new Error('请用逗号分开要铺的房间和使用的瓷砖。');
      const size = [millimetres(dims[1], dims[2] ?? dims[4]), millimetres(dims[3], dims[4] ?? dims[2])] as const;
      if (!size.every(n => Number.isFinite(n) && n > 0)) throw new Error('长宽须大于零。');
      if (isTile) {
        if (tile) throw new Error('请只指定一种瓷砖尺寸。');
        tile = size;
      } else {
        if (room) throw new Error('请只指定一组房间长宽。');
        room = size;
      }
    }
    if (joint) {
      if (jointMm !== undefined) throw new Error('请只指定一个缝宽。');
      jointMm = millimetres(joint[1], joint[2]);
      if (!Number.isFinite(jointMm)) throw new Error('缝宽须是有限数值。');
    } else if (/缝/.test(remainder)) {
      throw new Error('请输入缝宽及单位，例如留 3 毫米缝。');
    }
    if (!dims && !joint && /\d/.test(clause)) throw new Error('尺寸请写成长×宽，并写明单位。');
  }
  if (!room && !tile && jointMm === undefined && !roomName && !/排砖|铺砖|铺贴|排版/.test(text)) {
    throw new Error('请写明要铺的房间、瓷砖尺寸或缝宽。');
  }
  return { roomName, room, tile, jointMm };
}
