import { precedentTopology } from './topology-runtime.mjs';
export { validFacade, validTopologyShape, validSpatialGrid } from './topology-runtime.mjs';
// Plain ESM keeps the local Node gateway independent of TypeScript loaders and the geometry engine.
// Only builtLogic describes the original. The north-up sketches, routes and sizing are adaptations.
function precedent(id, architect, work, category, tags, source, builtLogic, rows, metrics, paths, designLesson) {
  const [frontageM, depthM, master, living, diningKitchen, circulation, garden] = metrics;
  const [arrival, domestic, privateRoute] = paths;
  return Object.freeze({
    id, architect, work, category, tags: Object.freeze(tags.split(' ')), source, builtLogic,
    topology: precedentTopology(id, category === 'detached', metrics),
    planDiagram: ['N ^ (adaptation)', ...rows, 'S v'].join('\n'),
    spatialMetrics: Object.freeze({
      basis: '转译建议，非原作实测。面宽进深为包络，百分比按套内净面积，余量供其他房间。',
      frontageM, depthM, garden,
      netPercent: Object.freeze({ master, living, diningKitchen, circulation }),
    }),
    circulationLogic: Object.freeze({ arrival, domestic, private: privateRoute }),
    designLesson,
  });
}

const house = 'detached', flat = 'apartment';
export const precedentCorpus = Object.freeze([
  precedent('mairea', 'Alvar Aalto', 'Villa Mairea', house, '花园 庭院 L型 聚餐 做饭',
    'https://www.alvaraalto.fi/en/architecture/villa-mairea/',
    'L形住宅围出花园，餐室望内院，经有顶通道接桑拿。',
    ['[服务-厨]<-[入口]->[餐厅]--[侧翼]', '   |             |          |', '[主卧]------[自由起居]---->花园', '                           开口'],
    [17, 13, 13, 20, 21, 7, 'L形半围南园'],
    ['入口经餐厅看园再入客厅', '北收服务翼，厨房短接餐桌', '主卧从起居西端折入'],
    '常聚餐家庭可围园设置连续客餐厅。北移服务间，保留主卧南窗和餐桌两侧通道。'),
  precedent('lange', 'Mies van der Rohe', 'Haus Lange', house, '花园 视线 聚餐 居办',
    'https://kunstmuseenkrefeld.de/en/Museum/Haus-Lange-Haus-Esters',
    '砖墙分隔连续的公共房间，大窗与露台把视线延伸至花园。',
    ['[书房]<-[门厅]----[厨]', '   |       |        |', '[主卧] | [厅]---->[餐]-->平台', '          花园-------+'],
    [16, 11, 14, 22, 19, 7, '露台接外园'],
    ['门厅转向连续会客空间', '厨房沿侧墙直送餐厅', '书房靠入口，卧区另设短厅'],
    '兼顾访客和居办时用错位墙端框景，避免入户视轴直对床位。'),
  precedent('tugendhat', 'Mies van der Rohe', 'Villa Tugendhat', house, '花园 视线 核心盒 聚餐 做饭',
    'https://archiv.tugendhat.eu/en/mies-online/photogallery-after-reconstruction-2012.html',
    '入口及寝区在上层，花园层以独立墙面和弧形隔断划分开放起居与餐区。',
    ['[静翼]<-[入口]--[服务核/厨]', '    |       |       |', '[主卧] | [厅]--墙端--[餐]', '           +-->花园平台'],
    [18, 12, 12, 23, 20, 7, '全宽临园'],
    ['入口绕墙端进入明厅', '厨房贴餐区背面', '单层转译将卧区分至入口另一侧'],
    '多人待客可用独立墙组织自由平面。避免隔断侵入餐厅3米净方或阻断采光。'),
  precedent('alem', 'Valerio Olgiati', 'Villa Além', house, '庭院 围合 私密 花园',
    'https://arqa.com/en/_arqanews-archivo-en/villa-alem-in-alentejo.html',
    '高墙围合露天花园，起居面向庭院，寝区通过较暗的过渡空间到达。',
    ['[厨餐]--[门厅]--[起居]', '   |              |', '[侧廊] | 内院 | [静廊]', '[次卧] | 南园 | [主卧]'],
    [17, 15, 13, 18, 19, 10, '高墙内院转南开口U形'],
    ['暗门厅转向明院', '厨房和餐区沿北边共墙', '两侧短廊各接一组卧室'],
    '邻里视线密集时向内借景。用短厅代替完整环廊，南院不能挤窄卧室。'),
  precedent('solo', 'Pezo von Ellrichshausen', 'Solo House', house, '庭院 围合 洄游 私密',
    'https://www.architecturalrecord.com/articles/8541-solo-house',
    '架空方体围绕露天水院，周边空间可在外景与内院之间切换。',
    ['[入]->[餐厨]---[厅]', ' |       |       |', '[廊]  露天水院  [廊]', '[主卧]  南庭  [次卧]'],
    [16, 15, 13, 19, 20, 10, '中央水院转开口庭院'],
    ['入户沿院边至起居', '备餐沿院北侧直接上桌', '两翼各自止于卧室'],
    '重视独处的家庭可借内外双景形成明暗序列，洄游只留在公区，卧室绝不穿堂。'),
  precedent('house-1101', 'HARQUITECTES', 'House 1101', house, '花园 缝隙 多代 做饭',
    'https://www.harquitectes.com/en/proyectos/house-1101/',
    '三个砖体之间分别容纳入口和可在冬季温室、夏季门廊之间转换的起居空间。',
    ['[儿童] |入| [厨] |厅| [父母]', '   +<---+--->[餐]-->+---->+', '[次卧]  光缝       灰空间 [主卧]', '             南花园'],
    [19, 10, 13, 18, 22, 8, '平行体块间的采光缝接花园'],
    ['从第一道缝进入家庭中心', '中央厨房兼顾餐桌与门廊', '亲子房置于两端'],
    '有孩子的家庭可把体块间隙做成可用的客厅。露天缝不能充当全天候必经通道。'),
  precedent('slit', '张雷 / AZL', '混凝土缝之住宅', house, '缝隙 视线 居办 私密',
    'https://www.archdaily.cn/cn/627161/hun-ning-tu-feng-zhi-zhai-azl-architects',
    '南京住宅通过Z形玻璃缝为混凝土体量内部引入自然光。',
    ['[工作]<-[入]--[厨]', '   |    采光缝    |', '[短厅]---+----[餐]', '[主卧] | [厅]-->小院'],
    [12, 12, 14, 19, 19, 8, '侧院与折线采光缝'],
    ['入口沿亮缝转入客餐', '餐厨沿一侧连续布置', '短厅屏蔽工作访客'],
    '临街居办可借窄缝给深处引光。不能用玻璃缝代替卧室外窗或把缝计入净面积。'),
  precedent('split', '张永和', '二分宅 (Split House)', house, '双翼 庭院 居办 多代 适老',
    'https://arquitecturaviva.com/works/casa-escindida-shui-guan-',
    '两个分开的体量顺地形转折，在中间形成庭院。',
    ['[办公]<--[入]-->[餐厨]', '  |        |       |', '[前厅]  庭院  [起居]', '[长辈]  南开口 [主卧]'],
    [18, 13, 13, 18, 19, 9, '双翼夹院'],
    ['入口即分访客和家人', '采购从门厅直达餐厨', '隔院分寝，长辈近客卫'],
    '多代或在家接客时让入口分流，保留室内无台阶联系，避免长辈夜间穿院。'),
  precedent('haldenstein', 'Peter Zumthor', 'Haldenstein', house, '庭院 双翼 居办 私密',
    'https://www.chur-kultur.ch/en/suche/atelier-zumthor-haldenstein_AfTZFTp',
    '哈尔登施泰因自宅和工作室群将工作、居住与花园相联系。',
    ['[工作室]<-[入口]--[厨餐]', '    |       |       |', '[会客] | 静院 | [起居]', '       | 花园 | [主卧]'],
    [17, 13, 12, 18, 19, 9, '工作翼隔院望向住宅'],
    ['近门接待，不入内宅', '餐厨靠住宅翼入口', '卧区在起居深处避开访客'],
    '长期居办时以院分隔噪声，书房需有独立采光与完整书桌墙。'),
  precedent('pavilion', 'Gus Wüstemann', 'The Pavilion House', house, '核心盒 花园 聚餐 视线',
    'https://www.archdaily.com/955368/the-pavilion-house-gus-wustemann',
    '实体服务空间与敞开的亭式公共空间相互界定，起居向室外延伸。',
    ['[入口]-->[厨卫块]--[餐]', '   |               |', '[主卧] | [通长起居厅]', '         檐廊-->花园'],
    [16, 11, 13, 24, 19, 6, '檐廊接南园'],
    ['入户绕实墙看园', '备餐沿核心外沿展开', '主卧入口藏于核心背侧'],
    '喜欢聚会可用厨卫块腾出连续檐下起居面，勿以深檐遮挡主卧朝南采光。'),
  precedent('one-wall', 'Christian Kerez', 'House with One Wall', house, '核心盒 紧凑 私密 做饭',
    'https://www.kerez.ch/projects',
    '两户住宅以一片折墙分隔，转折改变两侧空间的宽窄与朝向。',
    ['[入口]-->[厨] | [卫]', '   |        +--+   |', '[餐]----[厅] | [主卧]', '         檐廊/外园'],
    [12, 11, 15, 21, 20, 7, '折墙端部向外园开放'],
    ['沿折墙进入开敞厅', '转折处收厨卫，厨房接餐桌', '墙后短厅接卧区'],
    '紧凑家庭可借墙背整合设备，保持房间正交，避免尖角与厨卫暗间。'),
  precedent('justk', 'AMUNT', 'JustK', house, '紧凑 零走廊 适老 多代',
    'https://www.archdaily.com/430965/justk-amunt-architekten-martenson-und-nagel-theissen',
    '紧凑坡地家庭住宅以不同高度组织生活和睡眠，充分使用有限体积。',
    ['[次卧]<-[入]-[厨]', '   |      |    |', '[卫]--[短厅]--[餐]', '[主卧] | [客厅]->外园'],
    [11, 10, 15, 21, 20, 7, '紧凑外园'],
    ['玄关兼收纳，直入公区', '厨房紧贴入口和餐桌', '共享短厅到卧卫'],
    '小面积家庭借用高效收纳。适老转译取消高差，先留回转净空再布柜。'),
  precedent('trubbach', 'Peter Märkli', 'Trübbach', house, '紧凑 视线 零走廊 居办',
    'https://hiddenarchitecture.net/two-single-family-houses/',
    '两栋独立住宅以有比例的房间和窗洞组织立面与景框。',
    ['[书房]<-[门厅]-[厨]', '   |       |     |', '[次卧] | [餐]---[厅]', '[主卧]    窗景-->外园'],
    [12, 10, 15, 20, 21, 7, '独立外园框景'],
    ['从门厅经餐入厅', '厨餐共墙少折返', '书房临入口，主卧另向南'],
    '居办小家庭以近方房间减少余角。先验床柜和开门，再定框景轴线。'),
  precedent('san-riemo', 'Summacumfemmer + Büro Juliane Greb', 'San Riemo', flat, '聚餐 多代 零走廊 弹性 适老',
    'https://summacumfemmer.com/027-2/',
    '合作住宅在可变房间与共享空间间调节边界，冬园立面联系各户。',
    ['[弹性房]<-[入]--[厨卫]', '    +--[Portego餐厅]--+', '[主卧] | [厅] | [次卧]', '         冬园'],
    [11, 11, 14, 20, 22, 6, '共享边廊，无私院'],
    ['入户直达可停留的中央大厅', '沿大厅一边上菜', '卧室分别从厅边进入'],
    '多代共餐用Portego式可居大厅替代暗廊，通道绕开座椅，保留独立卧门。'),
  precedent('110-rooms', 'MAIO', '110 Rooms', flat, '紧凑 零走廊 弹性 居办 做饭',
    'https://www.maio-architects.com/project/110-rooms/',
    '五室单元以小厨房所在的中间房为中心，房间互联，湿区位置支持用途互换。',
    ['[弹性房]<-[入口]--[卫]', '             |', '[书房]---[中央餐厨]-->[厅]', '[主卧]   南窗/无院'],
    [10, 10, 16, 20, 21, 5, '无私院，南北开窗'],
    ['入户到中央餐厨', '备餐与共餐共用中心房', '卧室独立接公区，书房可换用'],
    '小家庭预留居办变化。均衡尺度仍需主卧最大朝南，改作卧室后不可穿行。'),
  precedent('kalkbreite', 'Müller Sigrist', 'Kalkbreite', flat, '多代 适老 聚餐 弹性 私密',
    'https://www.kalkbreite.net/bauten/kalkbreite',
    '合作住宅组合多种居住单元和共享设施，集群可同时保留小户私域。',
    ['[卫]-[入口]--[共享厨]', '  |     |        |', '[长辈]<-[共餐厅]->[厅]', '       [主卧] | 共享院'],
    [12, 12, 13, 19, 22, 9, '公共内院，户内不计'],
    ['入口分至共享厅和独立套间', '集中备餐，餐厅邻近储藏', '长辈就近用卫，双卧不互穿'],
    '多代家庭以小套间围绕共享餐桌，紧凑时先保留卧卫通行，避免重复小厨房。'),
  precedent('wintergarden', 'Lacaton & Vassal + Frédéric Druot + Christophe Hutin', 'Wintergarden (Grand Parc Bordeaux)', flat, '花园 视线 适老 聚餐',
    'https://www.lacatonvassal.com/index.php?idp=80',
    '波尔多大公园住宅改造在原住户外侧增加冬园与阳台，形成气候缓冲带。',
    ['[次卧]<-[入]--[厨卫]', '   |      |      |', '[主卧] | [客厅]--[餐]', '   +----全宽冬园----+'],
    [11, 10, 15, 22, 19, 7, '全宽气候缓冲廊，无私院'],
    ['入口指向明亮起居面', '靠北备餐向南就餐', '卧室和厅分别接缓冲廊'],
    '重视阳光的家庭可借全宽外缘拓展视野。冬园不抵扣套内预算，不借邻户侧墙采光。'),
  precedent('boxes', '青山周平 / B.L.U.E.', '灯市口胡同住宅（盒子洄游）', house, '紧凑 洄游 居办 核心盒 做饭',
    'https://www.archdaily.com/799762/dengshikou-hutong-residence-in-beijing-blue-architecture-studio',
    'L形胡同住宅用不同高度的木盒容纳活动，在盒子间保留连续公共空间。',
    ['[入]-->[厨房]--[书房]', '  |  [卫/收纳盒]  |', '[厅]<----[餐厅]---+', '[主卧] | 小院'],
    [10, 11, 16, 20, 21, 6, '折角小院'],
    ['入户绕盒到厅', '厨房经餐桌回起居收纳', '卧室停在公区环线外'],
    '紧凑居办可围核心盒组织家务洄游，净宽不足时取消次路，不能挤成狭长房。'),
  precedent('azuma', '安藤忠雄 (Tadao Ando)', '住吉的长屋 (Azuma House)', house, '窄深 紧凑 庭院 围合 私密 视线',
    'https://www.archdaily.com/617090/ad-classics-azuma-house-tadao-ando',
    '窄面宽大进深三段式混凝土住宅，以中段光井/核心区彻底隔离临街公区与深处静区。',
    ['[主卧套间(静)]-[衣帽/主卫]', '       | (双面采光)', '[次卧]--[明廊]--[客卫]', '[纵向楼梯]--[通廊]--[双口厨]', '[南向满面宽客餐厅 + 入户]'],
    [6, 15, 16, 24, 18, 8, '窄深三段式：前公—中核—后静'],
    ['临街满面宽直入客餐厅，绝不贴主卧门', '中段厨卫与纵向楼梯收拢成服务核，双口厨房360°洄游', '私密卧区退守最深安静端，占角获双面采光'],
    '窄深地块（如6×15m）严禁把卧室贴在入户大门旁切出长暗廊；南入户采用前公—中核—后静，北入户采用北公—中核—南静。'),
  precedent('bow-wow', '犬吠工作室 (Atelier Bow-Wow)', 'House & Atelier Bow-Wow', house, '窄深 紧凑 核心盒 洄游 居办 零走廊',
    'https://www.archdaily.com/157098/house-atelier-bow-wow-atelier-bow-wow',
    '东京狭长地块住宅，将楼梯与厨卫服务带沿纵向单侧收拢，释放完整无柱的被服务起居空间。',
    ['[静区卧房]   | [主卫/衣帽]', '   +-[短明廊]-+ [客卫]', '[纵向楼梯]--[中厅]--[厨房]', '[满面宽起居/办公 + 入户]'],
    [6, 15, 15, 25, 18, 7, '单侧服务厚墙解放完整面宽'],
    ['入口直接展开满面宽公区，零狭长玄关暗道', '厨卫沿同侧外墙排成一字给排水服务厚墙', '楼梯纵向贴侧墙布置，绝不横占6m面宽'],
    '遵循路易·康服务/被服务分离：6m窄面宽必须纵向排布双跑楼梯并与厨卫成带，让沙发电视与餐桌完整贴实墙落地。'),
]);

const interests = [
  [/庭院|院子|带院|院落|courtyard/i, '庭院'], [/花园|园景|garden/i, '花园'],
  [/围合|内院|中庭|天井|环廊|U型/i, '围合'], [/L型/i, 'L型'], [/分翼|双翼/, '双翼'],
  [/适老|老人|长辈|父母|轮椅|无障碍|accessible/i, '适老'],
  [/多代|[二三23]代|父母|长辈|同堂|parents/i, '多代'],
  [/办公|书房|工作室|居办|office|study/i, '居办'], [/紧凑|小户|方正|矩形|正方形|长方形|rectangular|square|compact/i, '紧凑'],
  [/聚餐|聚会|待客|宴|朋友|hosting/i, '聚餐'], [/做饭|餐厨|厨房|烹饪|爆炒|cook/i, '做饭'],
  [/采光缝|缝隙/, '缝隙'], [/框景|视线|对景/, '视线'], [/洄游|回游/, '洄游'],
  [/隐私|私密/, '私密'], [/弹性|灵活/, '弹性'], [/零走廊|少走廊/, '零走廊'], [/核心盒/, '核心盒'],
  [/窄|细长|条形|长条|面宽入|南(?:向|侧|边)?入户|(?:5|6|7)\s*(?:m|米)?\s*[*×x乘]\s*1[2-9]/i, '窄深'],
];

export function selectRelevantPrecedents(text, limit = 4) {
  const query = text.normalize('NFKC').replace(/(?:不要|无需|不想要)[^，,。;；\n]*/g, '');
  const area = Number(query.match(/(\d+(?:\.\d+)?)\s*(?:平|m2|sq\.?\s*m)/i)?.[1]);
  const category = /公寓|平层|商品房|板楼|集合住宅|apartment|condo|flat/i.test(query) ? flat
    : /独栋|自建|别墅|带院|院子|庭院|花园|villa|detached/i.test(query) ? house
    : area < 85 ? flat : area > 145 ? house : undefined;
  const tags = interests.filter(([re]) => re.test(query)).map(([, tag]) => tag);
  const dim = query.match(/(\d+(?:\.\d+)?)\s*(?:m|米)?\s*[*×x乘]\s*(\d+(?:\.\d+)?)\s*(?:m|米)?/);
  const narrowPlot = dim ? Number(dim[1]) / Number(dim[2]) < 0.78 : false;
  const score = (p) => {
    const { frontageM, depthM } = p.spatialMetrics;
    const fit = area ? Math.min(3, Math.abs(area - frontageM * depthM * 0.8) / 30) : 0;
    const aspectBonus = narrowPlot && frontageM / depthM < 0.65 ? 10 : 0;
    return (p.category === category ? 12 : 0) + tags.filter(t => p.tags.includes(t)).length * 4
      + aspectBonus + (query.toLowerCase().includes(p.work.toLowerCase()) ? 20 : 0) - fit;
  };
  return precedentCorpus.slice().sort((a, b) => score(b) - score(a)).slice(0, Math.max(0, Math.min(4, limit)))
    .map(({topology: g,...reference}) => ({...reference,topology: {
      entryFacade:g.entryFacade, envelope:g.envelope,
      nodes:g.nodes.map(n => [n.id,n.role,n.group]),
      edges:g.edges.map(e => [e.from,e.to,e.kind]), circulationLoops:g.circulationLoops,
    }}));
}

const strategies = ['detached-l-garden', 'detached-u-courtyard', 'detached-compact-villa',
  'apt-balanced-through', 'apt-compact-home'];
const shapes = ['rectangular', 'l-shape', 'u-shape'];
const functions = ['master', 'living', 'dining', 'kitchen', 'secondaryBedroom', 'study', 'bathroom'];
const record = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const short = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

export function validDesignGuidance(p) {
  if ('planShape' in p && !shapes.includes(p.planShape)) return false;
  if ('footprintM' in p) {
    const f = p.footprintM;
    if (!record(f) || Object.keys(f).length !== 2 || !Object.hasOwn(f, 'widthM') || !Object.hasOwn(f, 'depthM')
      || !Number.isFinite(f.widthM) || !Number.isFinite(f.depthM)
      || f.widthM < 5 || f.widthM > 30 || f.depthM < 5 || f.depthM > 30
      || Math.max(f.widthM / f.depthM, f.depthM / f.widthM) > 3) return false;
  }
  if ('preferredStrategy' in p && !strategies.includes(p.preferredStrategy)) return false;
  if (!('designReasoning' in p)) return true;
  const d = p.designReasoning;
  const required = ['summary', 'circulationPlan', 'referencedPrecedents', 'roomBudgetsM2'];
  const allowed = [...required, 'spatialSimulation'];
  if (!record(d) || !required.every(k => Object.hasOwn(d, k)) || Object.keys(d).some(k => !allowed.includes(k)))
    return false;
  if ('spatialSimulation' in d) {
    const sim = d.spatialSimulation;
    if (!Array.isArray(sim) || sim.length < 1 || sim.length > 6 || !Array.from(sim).every(s => short(s, 260)))
      return false;
  }
  const { referencedPrecedents: refs, roomBudgetsM2: budgets } = d;
  return short(d.summary, 280) && short(d.circulationPlan, 280)
    && Array.isArray(refs) && refs.length >= 1 && refs.length <= 3
    && Array.from(refs).every(r => short(r, 160)) && new Set(refs.map(r => r.trim())).size === refs.length
    && record(budgets) && Object.keys(budgets).length > 0
    && Object.entries(budgets).every(([k, n]) => functions.includes(k) && Number.isFinite(n) && n >= 3 && n <= 65);
}
