import localFurniture from './local-furniture.json';
import pieces from './furniture-pieces.json';
import sets from './furniture-sets.json';
export { pieces, sets };
export const authoredFurniture = new Set(pieces.map(p => p.id));

// Keep original identifiers and bounds for projects saved before APP-009.
export const catalog: {id:string;name:string;w:number;d:number;h:number;url?:string;preview?:string;anchor?:string;slots?:string[]}[] =[
  {
    "id": "sofa",
    "name": "沙发",
    "w": 2240,
    "d": 920,
    "h": 851.445398491816
  },
  {
    "id": "club",
    "name": "休闲椅",
    "w": 850.0000000000001,
    "d": 850.0000000000001,
    "h": 816.6689210327424
  },
  {
    "id": "coffee",
    "name": "茶几",
    "w": 1100,
    "d": 580,
    "h": 393.2034250853416
  },
  {
    "id": "table",
    "name": "餐桌",
    "w": 1580,
    "d": 850,
    "h": 752.110166774216
  },
  {
    "id": "chair",
    "name": "餐椅",
    "w": 480,
    "d": 531,
    "h": 825.5249253422577
  },
  {
    "id": "bed",
    "name": "双人床",
    "w": 1840,
    "d": 2150,
    "h": 1054.2131399565271
  },
  {
    "id": "night",
    "name": "床头柜",
    "w": 490,
    "d": 442.00000000000006,
    "h": 510
  },
  {
    "id": "case",
    "name": "衣柜",
    "w": 1600,
    "d": 622.0000000000001,
    "h": 2300
  },
  {
    "id": "desk",
    "name": "书桌",
    "w": 1350,
    "d": 630,
    "h": 752.110166774216
  },
  {
    "id": "lamp",
    "name": "落地灯",
    "w": 460,
    "d": 460,
    "h": 1589.9999999999998
  }
]

catalog.push(...localFurniture, ...pieces);
