import config from './real-layer-directives.json' with { type: 'json' };
function freeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze);
  return Object.freeze(value);
}
export const realLayerConfig = freeze(config);

// Ching's organization types mapped to the existing SpatialConceptId vocabulary.
export const spatialPrototypes = freeze([
  ['centralized','island-core','环绕服务核组织连续洄游'],
  ['linear','axial-gallery','贯通画廊串联两翼'],
  ['clustered','light-slit','光缝分隔不同作息的寝区'],
  ['radial','courtyard-pavilion','转角庭院连接两条采光翼'],
  ['grid','service-poche','模数网格配合贴边服务厚墙'],
].map(([id,concept,guidance]) => ({id,concept,guidance})));

export const knowledgeCards = freeze([
  [127,'私密梯度','访客 待客 来客 私密 两室 hosting','接待来客','访客穿越寝区','玄关经公厅、客卫短廊至寝区，主卧最深',1,2],
  [130,'入口过渡空间','独栋 玄关 入户 换鞋 收纳','归家收纳','开门直视灶厕','以柜墙转折引向厅景',1,4],
  [159,'双面采光','通透 阳光 双面采光 边套 南北','深进深住宅','单侧眩光与暗角','客餐据角或贯通两翼，廊端见窗',1,0],
  [131,'穿过房间的流线','小户型 洄游 环线 环形 行动环线 圆形线 绕圈 闭环 天井 西厨 岛台 少走廊 得房率 轮椅 适老 无障碍','紧凑通行与公共环形趣味','死胡同走廊、把客餐厅挤在一个角落而用空走廊绕圈，或把卫生间放在洄游正中央','绕中心天井景观或公共西厨/展示中岛串联客厅影音、独立餐厅、书房阅览等真实公共功能区形成 360° 生活闭环，绝不做无功能的纯环绕空走廊，严禁以卫生间作洄游中心，厨卫梯优先北置',0,4],
  [143,'卧室群组与零共墙分寝','三代 多代 二孩 安静 睡眠 老人 长辈 分寝 multi-gen','代际作息不同','共墙互扰','光缝或服务间分隔两端卧室',2],
  [139,'农舍厨房 / 社交中岛厨房','做饭 开放式厨房 开放厨房 中岛 客餐厨 亲子 聚餐 open-kitchen','共同烹饪','厨师孤立，上菜绕行','明厨紧邻餐桌，留互动边并缩短买菜路线',0],
  [136,'夫妻私密领地','夫妻 主卧 套间 孩子 父母 三室','亲子同住','主卧暴露在公区','衣帽间缓冲主卧与独卫',2,4],
  [142,'序列化的空间韵律','画廊 仪式感 框景 层次 轴线 直线 折线 Z型 Z字 曲折 蜿蜒','强调活动路线趣味与到达体验','一览无余或缺乏路径节奏','主动编排直线贯通、L 型折线、Z 型错位曲折或 360° 环形洄游等活动路线，形成“收—折—放—静”的节奏',1],
  [128,'室内外边界与灰空间','院子 庭院 院落 露台 阳台 景观 喝茶 花园 courtyard','沿院生活','院子可见不可达','客餐朝院，檐下过渡，分开景窗和生活门',3],
  [135,'光明织锦','光影 侘寂 极简 明廊 暗廊','借光寻路','转角暗且迷向','廊端或转角以光缝引路',2,1],
  [145,'独立储藏与厚墙收纳','杂物 紧凑 储藏 厚墙 极简 收纳 compact','物品较多','过道被占','厨卫梯柜并入厚墙或岛核',4,0],
  [152,'半私密工作角','居家办公 办公 书房 自由职业 wfh office','弹性工作','暗室或噪声','厅端借光，用可闭合隔断隔音',4,2],
  [134,'禅意景窗与借景','狭长 窄地 窄深 借景 邻里 西晒 narrow','相邻较近','开窗损害隐私','轴端框景，卧室留实墙靠床',1],
  [144,'洁净干湿分离','干湿分离 早高峰 洗漱 三分离 两卫','多人晨起','如厕与盥洗排队','外置干区靠廊，遮挡便器视线',4],
  [147,'公共用餐中心','大家庭 餐桌 用餐 聚餐 交流 聚会 宴客','日常团聚','餐位挤占通道','餐桌近明厨和起居，椅后留通道',0,3],
  [133,'阶梯作为空间舞台','楼梯 复式 多层 上楼','多层独栋','梯间暗且扰眠','梯靠公厅采光边，避开床头墙',0,4],
  [138,'多卧朝南与北向服务带','朝南 朝东 朝向 东南 晨光 老人房 日照 卧室 采光 独栋','南向日照与热工缓冲','卧室偏北阴冷或服务间抢占南向采光面','尽可能让更多卧室（主卧+次卧）与客厅朝南布置，将厨房、卫生间、楼梯等辅助服务空间优先集中朝北布置充当热工与声学缓冲层',2],
  [191,'室内空间渗透','显大 大平层 通厅 小户型 开阔 渗透','小面积显大','隔墙切碎视线','合并客餐厨或书房，保留对角长视线',4,1],
].map(([code,title,tags,triggerScene,spatialTension,topologyGuidance,...motifs],i) => ({
  id:'Card-'+String(i+1).padStart(2,'0'), code:'#'+code, title, triggerTags:tags.split(' '),
  triggerScene, spatialTension, topologyGuidance, motifHints:motifs.map(n=>spatialPrototypes[n].concept),
})));

export function selectRelevantKnowledgeCards(text, limit=3, {weights={}}={}) {
  const query = text.normalize('NFKC').toLowerCase().replace(/open kitchen/g,'open-kitchen').replace(/(?:不要|无需|不需要)[^，,。；]*/g,'');
  return knowledgeCards.map(card => ({
    card, score: (weights[card.id] ?? 1) * (Number(query.includes(card.title)) * 3 +
      card.triggerTags.reduce((n,tag)=>n + Number(query.includes(tag)),0))
  })).sort((a,b)=>b.score-a.score).slice(0,Math.max(2,Math.min(4,Number.isFinite(limit)?limit:3))).map(x=>x.card);
}

const hints = {
  topologyGraph:'重建合法节点与连接', spatialIntent:'修正母题和意象字段', spatialGrid:'修正矩阵和房间代号',
  kitchen_conflict:'开放与封闭厨房冲突，保留明确需求', footprint_conflict:'净面积超过墙内可用面积，不得放宽边界',
  room_budget:'房间数量与可用面积冲突，复核推断项', courtyard_conflict:'核对庭院与建筑类型及轮廓',
  feasibility:'核对房间需求与可用面积，保留硬边界', hard_audit:'调整分区与空间占比以通过硬审计',
  door_clearance:'调整门位并留足扣框净宽',wheelchair_turn:'扩大无障碍回转区',
  bed_side_clearance:'增加床侧通道',corridor_clearance:'加宽通廊',
  kitchen_clearance:'厨房列过窄，请调整服务核占比', bedroom_daylight:'卧室贴临外墙采光面',
  privacy:'经短廊缓冲卧室与客卫', suite:'主卫只向套内开放', isolated:'接通入口与孤立房间',
  'privacy-depth':'调整主卧入口深度至三到四步', 'kitchen-bath-conflict':'取消厨卫直连',
  shape:'匹配轮廓', entry:'保留唯一且朝向一致的入口', stair:'核对楼层与楼梯', kitchen:'匹配厨房开闭要求',
  program:'核对卧室卫浴数量', study:'补足工作室', loop:'闭合环路', schema:'修正拓扑格式',
  site:'遵守用地和层数', sleep:'扩大寝区净空', day:'保证通厅完整', traffic:'调整走廊与楼梯比例',
  doors:'调整门位与净空', windows:'增加外墙采光', area:'重配净面积预算', routes:'连通公共路径',
  ...Object.fromEntries(['duplicate-node','endpoint','duplicate-edge','role','kitchen-link','service-disturbs-bedroom'].map(k=>[k,'修正节点角色及邻接'])),
  ...Object.fromEntries(config.requiredPathfindingRoutes.map(k=>[k,'沿公区边缘留出连续通道，避开家具和门扇'])),
};
const routes = ['回卧','买菜','上菜','来客如厕','次卧夜行','上楼'];
// Never copy provider messages, arbitrary room names or geometry into a repair prompt.
export function formatRepairDiagnostics({topology,audit,feasibility,walks=[],failed_rules=[]}={}) {
  const rules = new Map();
  function add({rule,room,actual_mm,required_mm}) {
    if (typeof rule!=='string' || !Object.hasOwn(hints,rule)) return;
    const item={rule,hint:hints[rule]};
    if (['厨房','主卧','次卧','卧室','卫生间','玄关','客厅','走廊'].includes(room)) item.room=room;
    for (const [key,value] of Object.entries({actual_mm,required_mm}))
      if (Number.isFinite(value) && value>=0 && value<=30000) item[key]=Math.round(value);
    rules.set(rule,item);
  }
  for (const {code} of topology?.issues ?? []) add({rule:code});
  for (const failure of audit?.clearanceFailures ?? []) add(failure);
  for (const [rule,ok] of Object.entries(audit?.checks ?? {})) if (!ok) add({rule});
  if (feasibility?.feasible===false) {
    add({rule:'feasibility'});
    for(const message of feasibility.suggestions ?? []) {
      if(message.includes('厨房')) add({rule:'kitchen_conflict'});
      else if(message.includes('庭院')) add({rule:'courtyard_conflict'});
      else if(message.includes('外墙')) add({rule:'footprint_conflict'});
      else if(/卧室|房间|三居|书房/.test(message)) add({rule:'room_budget'});
    }
  }
  for (const walk of walks) if (!walk.points.length) add({rule:config.requiredPathfindingRoutes[routes.indexOf(walk.name)]});
  failed_rules.forEach(add);
  return {failed_rules:[...rules.values()].slice(0,12)};
}
