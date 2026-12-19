// Local offsets use the plan's +Y-up coordinates. Recenter each arrangement at its footprint.
export function arrange(s,style,pieces) {
  const result=[];
  const p=(key,x=0,y=0,angle=0)=>({asset:key+'_'+s,x,y,angle});
  const pair=(key,x,y,angle=0)=>[p(key,-x,y,-angle),p(key,x,y,angle)];
  function add(name,...items){
    const boxes=items.map(({asset,x,y,angle})=>{
      const {w,d}=pieces.find(a=>a.id===asset);
      const c=Math.abs(Math.cos(angle*Math.PI/180)),t=Math.abs(Math.sin(angle*Math.PI/180));
      const a=(w*c+d*t)/2,b=(d*c+w*t)/2;
      return [x-a,y-b,x+a,y+b];
    });
    const [l,b,r,t]=[0,1,2,3].map(i=>(i<2?Math.min:Math.max)(...boxes.map(q=>q[i])));
    const id='set_'+s+'_'+String(result.length+1).padStart(2,'0');
    result.push({id,name,style,w:Math.ceil(r-l),d:Math.ceil(t-b),preview:'/furniture/'+id+'.jpg',
      items:items.map(i=>({...i,x:i.x-Math.round((l+r)/2),y:i.y-Math.round((b+t)/2)}))});
  }
  add('客厅会客',p('sofa'),p('coffee',0,-1170),p('club',1630,-1160,-67),p('lamp',-1480,118));
  add('双人小厅',p('sofa_duo'),p('coffee_round',0,-1150),p('table_side',1150,0));
  add('围合客厅',p('sofa'),...pair('club',1380,-1250,-65),p('coffee_round',0,-1210));
  add('对坐品茶',...pair('club',889,0,-75),p('table_side'));
  add('窗边阅读',p('club'),p('lamp_arc',-960,175),p('table_side',705,-84));
  add('午后小憩',p('chaise'),p('lamp',-1200,108),p('coffee_round',417,-1100));
  add('家庭影院',p('sofa'),p('coffee',0,-1150),p('tvunit',0,-2710,180));
  add('视听收纳',p('tvunit'),...pair('shelf',1550,0));
  add('长桌六席',p('table'),...pair('chair',489,830),...pair('chair',489,-830,180),...pair('chair',1290,0,-90));
  add('四人圆桌',p('table_round'),p('chair',0,983),p('chair',0,-983,180),...pair('chair',983,0,-90));
  add('二人早餐',p('table_small'),...pair('chair',773,0,-90));
  add('长凳家宴',p('table'),...pair('chair',486,834),p('bench',0,-779,180),p('cabinet',0,1810));
  add('吧台双席',p('table_bar'),...pair('stool_bar',410,-548,180));
  add('餐边陈列',p('cabinet'),p('shelf',-1390,0),p('lamp',1130,0));
  add('主卧安寝',p('bed'),...pair('night',1286,818),p('bench',0,-1453));
  add('次卧阅读',p('bed_single'),p('night',-921,803),p('lamp',922,783));
  add('双床客房',...pair('bed_single',1014,0),p('night',0,785));
  add('衣橱更衣',p('wardrobe'),p('mirror',1290,0),p('bench',0,-960));
  add('晨起梳妆',p('vanity'),p('stool',0,-622,180),p('dresser',1065,0));
  add('床尾收纳',p('bed'),p('night',-1300,800),p('dresser',0,-2100,180));
  add('独立书房',p('desk'),p('chair',0,-748,180),p('shelf',-1324,0),p('lamp',1058,0));
  add('双人工作',...pair('desk',731,0),...pair('chair',731,-751,180));
  add('书墙阅览',...pair('shelf',566,0),p('club',-265,-1134,18),p('table_side',573,-1134));
  add('隔屏书案',p('screen',0,1000),p('desk'),p('chair',0,-755,180));
  add('玄关落物',p('console'),p('mirror',1058,0),p('stool',-941,0));
  add('入户换鞋',p('bench'),p('rack',-1390,0),p('mirror',1130,0));
  add('走廊端景',p('console'),p('lamp',-977,0),p('shelf_low',1367,0));
  add('衣帽间',p('dresser'),p('rack',-1212,0),p('stool',0,-624));
  add('屏风休憩',p('screen',0,689),p('chaise',0,-55),p('stool',1254,-49));
  add('起居角',p('sofa_duo'),p('shelf_low',-1552,0),p('stool',411,-959),p('table_side',-547,-923));
  return result;
}
