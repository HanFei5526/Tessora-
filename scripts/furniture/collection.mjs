import { atelier } from './geometry.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { arrange } from './sets.mjs';

const styles=[
  ['bau','包豪斯','bfc6ce','222329','b33222','163d85','e3ad2b','f5efdb'],
  ['creme','法式奶油风','cfaa72','f8ead4','e0ba9c','b08c71','bc8058','fff8eb'],
  ['line','现代简约','c2976c','b0b5ae','375753','25282a','ba7146','e9e8e1'],
  ['ming','中国古典','8a4829','dbc69e','753726','492419','bb893d','f3e2bf'],
];
const designs={
  sofa:['钢弦三人沙发','花瓣三人沙发','浮台三人沙发','格心罗汉榻'],
  sofa_duo:['朱红双人座','贝壳双人座','苔绿双人座','花窗双人榻'],
  club:['悬带扶手椅','云朵围椅','橡木休闲椅','月牙圈椅'],
  chair:['悬臂餐椅','花冠餐椅','弯背餐椅','四出头官帽椅'],
  stool:['圆盘软凳','奶油鼓凳','木脚圆凳','束腰圆凳'],
  bench:['管架长凳','分瓣长凳','低台长凳','矮围脚踏'],
  coffee:['蓝面长几','双柱椭圆几','薄板长几','束腰茶几'],
  coffee_round:['唱片圆几','罗纹圆几','岩灰圆几','如意圆几'],
  table_side:['黄盘边几','莲座边几','单柱边几','曲足香几'],
  table:['钢架餐桌','金线餐桌','白橡餐桌','牙板长桌'],
  table_round:['圆盘餐桌','旋柱餐桌','圆台餐桌','团圆桌'],
  table_small:['方格小桌','花园小桌','两人小桌','方茶桌'],
  desk:['蓝格写字台','奶油书桌','细框工作台','平头书案'],
  console:['几何玄关台','半月玄关台','悬边玄关台','翘头案'],
  bed:['钢框双人床','扇贝软床','平台双人床','花格架子床'],
  bed_single:['钢框单人床','花苞单人床','窄边单人床','格栅围子床'],
  night:['双色床头柜','波纹床头柜','悬边床头柜','铜扣床头柜'],
  cabinet:['原色餐边柜','线脚餐边柜','暗缝餐边柜','对开餐边柜'],
  tvunit:['低架视听柜','弧角电视柜','悬台电视柜','长条矮柜'],
  wardrobe:['拼色衣橱','双扇衣橱','通顶衣橱','圆角衣柜'],
  shelf:['管架书架','拱顶书架','错格书架','多宝格'],
  shelf_low:['双色矮架','波边矮架','横向矮架','博古矮架'],
  lamp:['乳白球灯','褶裙落地灯','细杆罩灯','方纱宫灯'],
  lamp_arc:['折臂阅读灯','弧线阅读灯','悬挑阅读灯','钓月提灯'],
  screen:['色块屏风','拱门屏风','竖栅隔断','花格屏风'],
  mirror:['钢圈穿衣镜','金边穿衣镜','长圆立镜','铜饰立镜'],
  rack:['球头衣帽架','花枝衣帽架','枝杈衣架','明式衣架'],
  dresser:['抽屉斗柜','圆钮斗柜','薄缝斗柜','药屉斗柜'],
  stool_bar:['高脚吧凳','莲瓣高凳','高脚木凳','高束腰凳'],
  table_bar:['高脚吧台','奶油高台','窄边高桌','立式茶台'],
  vanity:['圆镜妆台','金边梳妆台','浮镜妆台','月镜妆台'],
  chaise:['管架日床','贵妃榻','木台日床','美人靠'],
};
const out='apps/web/public/furniture';
mkdirSync(out,{recursive:true});
const pieces=[],sets=[],signs=[-1,1];
const range=n=>Array.from({length:n},(_,i)=>i);
const radial=(n,r,fn)=>range(n).forEach(i=>fn(r*Math.cos(i*2*Math.PI/n),r*Math.sin(i*2*Math.PI/n),i));
for(const [s,style,wood,seat,contrast,dark,accent,light] of styles){
  const B=s==='bau',F=s==='creme',M=s==='line',C=s==='ming',index=styles.findIndex(v=>v[0]===s);
  const frame=B?[wood,.2,.78]:[wood,.4,0,'wood'];
  const metal=[B?wood:F?'d9b375':M?'525354':accent,.29,.68];
  const cloth=c=>[c,B?.37:.89,0,B?undefined:'linen'];
  for(const [kind,names] of Object.entries(designs)) {
    const id=kind+'_'+s;
    const {box,post,tube,ball,turn,oval,exportAsset}=atelier();
    const colors={frame,base:[dark,.45],trim:metal,legs:frame,seat:cloth(kind==='sofa_duo'?contrast:seat),
      back:cloth(kind==='sofa_duo'?contrast:seat),pillow:cloth(B?accent:F?'e4bba2':M?'cc8760':'a24931'),
      cushion:cloth(light),accent:[accent,.42],panel:[B?contrast:F?'f4e3c9':M?'d2ae87':'9b5633',.46,0,M||C?'wood':undefined],
      top:B?[kind==='coffee'?dark:kind==='table_side'?accent:light,.34]:F?['f8ead3',.35]:M&&kind==='coffee_round'?[dark]:frame,
      shade:cloth(light),glass:['b7c4cb',.15,.62],blanket:cloth(M?dark:contrast),mattress:cloth(light),
      handles:metal,shelf:B?[light]:frame,case:B?[dark]:F?['eed8b8']:frame};
    const rod=(m,x,z,lo,hi,r,t=r)=>post(m,[x,lo,z],[x,hi,z],r,t);
    function feet(x,z,h,r=24) {
      for(const a of signs) {
        if(B) {
          const u=a*x;
          tube('frame',[[u,h,-z],[u,65,-z],[u,20,-z+8],[u,15,-z+56],[u,15,z-56],[u,20,z-8],[u,65,z],[u,h,z]],14);
        } else for(const b of signs) {
          const u=a*x,v=b*z;
          if(F) {
            turn('legs',[u,0,v],[[0,0],[r*.6,0],[r*.68,14],[r*.5,23],[r*.86,h*.68],[r*1.12,h*.81],[r*.88,h*.91],[r,h],[0,h]],1,24);
            rod('trim',u,v,5,19,r*.72);
          } else if(M) post('legs',[u+a*15,0,v+b*16],[u,h,v],r*.63,r);
          else {
            box('legs',[u,h/2,v],[r*1.85,h,r*1.85],6);
            box('base',[u,14,v],[r*2,28,r*2],5);
          }
        }
        if(C){
          box('frame',[a*x,h*.3,0],[25,24,z*2]);
          box('frame',[0,h*.23,a*z],[x*2,24,24]);
          for(const b of signs) box('frame',[a*(x-44),h-42,b*z],[125,23,31],6,[0,0,-a*.77]);
        }
      }
    }
    function piping(x,y,z,w,d,r,m='trim'){
      const a=w/2,b=d/2;
      const path=[];
      for(const [u,v,t] of [[1,1,0],[-1,1,1],[-1,-1,2],[1,-1,3]])
        for(let j=0;j<=4;j++){
          const ang=(t+j/4)*Math.PI/2;
          path.push([x+u*(a-r)+r*Math.cos(ang),y,z+v*(b-r)+r*Math.sin(ang)]);
        }
      tube(m,path,3,true);
    }
    function lattice(x,y,z,w,h) {
      for(const i of signs){
        box('frame',[x+i*w/2,y,z],[25,h+24,28]);
        box('frame',[x,y+i*h/2,z],[w,25,28]);
      }
      const n=Math.max(2,Math.round(w/190)), pitch=w/n;
      for(const a of signs) box('frame',[x,y+a*h*.32,z],[w,13,17],3);
      for(const i of range(n)){
        const u=x+w*((i+.5)/n-.5);
        const span=Math.min(pitch*.56,h*.39);
        if(i) box('frame',[u-pitch/2,y,z],[14,h,18],3);
        for(const a of signs) {
          box('frame',[u+a*span/2,y,z],[13,span+11,16],3);
          box('frame',[u,y+a*span/2,z],[span,13,16],3);
          const len=(h-span)/2;
          box('frame',[u,y+a*(span+len)/2,z],[13,len,16],3);
        }
        if(i===Math.floor(n/2) && n%2===1) {
          box('panel',[u,y,z],[span,span,14],5);
          ball('trim',[u,y,z+5],[span*.29,span*.29,10]);
        }
      }
    }
    function mirror(y,z,r,h) {
      ovalFace('frame',r+25,h+25,32,z);
      ovalFace('trim',r+10,h+10,12,z+18);
      ovalFace('glass',r,h,13,z+22);
      function ovalFace(m,a,b,t,v){
        const path=range(32).map(i=>[a*Math.cos(i*Math.PI/16),y+b*Math.sin(i*Math.PI/16),v]);
        tube(m,path,Math.min(11,t*.4),true);
        boxDisc(m,[0,y,v],a,b,t);
      }
    }
    function boxDisc(m,[x,y,z],a,b,t){
      // Flatten an ellipsoid to give the mirror a convex edge.
      ball(m,[x,y,z],[a,b,t*.5]);
    }
    if(['sofa','sofa_duo','club','chaise'].includes(kind)){
      const solo=kind==='club',day=kind==='chaise',n=solo||day?1:kind==='sofa'?3:2;
      const w=solo?790:day?1770:n*685+208,d=solo?775:885,x=w/2-62,z=d/2-65;
      const seatW=w-(day?42:208);
      feet(x-20,z-12,F?170:260,32);
      box(B?'base':'frame',[0,F?203:275,0],[w-60,F?145:84,d-46],F?71:20);
      for(const i of range(n)){
        const u=seatW*((i+.5)/n-.5),v=day?0:64,l=day?d-62:d-185;
        box('seat',[u,365,v],[seatW/n-8,146,l],F?72:45,undefined,13);
        piping(u,369,v,seatW/n-6,l+2,F?77:51,B?'base':'back');
      }
      if(B) {
        for(const a of signs){
          const u=x*a;
          tube('frame',[[u,275,z],[u,538,z],[u,593,z-12],[u,602,z-80],[u,602,-z+35],[u,589,-z],[u,504,-z],[u,262,-z]],16);
          box('seat',[u,607,-15],[89,45,d-228],19);
          post('frame',[u,270,-z],[u,day?604:798,-z-44],15);
        }
        for(const y of day?[545]:[520,729]){
          post('frame',[-x,y,-z-22],[x,y,-z-22],14);
          box('back',[0,y,-z+4],[w-130,day?95:171,78],27,[-.1,0,0],7);
        }
      } else if(C) {
        if(solo){
          tube('frame',[[-x,584,230],[-x,658,0],[-x*.82,760,-225],[0,832,-z],[x*.82,760,-225],[x,658,0],[x,584,230]],26);
          box('panel',[0,571,-z+12],[154,505,35],15,[-.065,0,0]);
          for(const a of signs){
            rod('frame',a*x,190,310,605,18);
            rod('frame',a*x*.82,-225,310,760,18);
          }
        } else {
          lattice(0,day?490:543,-z,w-115,day?367:474);
          for(const a of signs){
            box('frame',[a*x,618,0],[50,44,d-80],16);
            for(const j of range(6)) rod('frame',a*x,(j-2.5)*(d-140)/5,300,610,14);
          }
        }
      } else {
        const count=F?(solo?5:day?7:n*3):n;
        for(const i of range(count)){
          const u=(i+.5)/count-.5,v=(w-88)*u,hh=day?336: F?555-425*u*u:490;
          box('back',[v,295+hh/2,-z+(F?335*u*u:0)],[(w-88)/count+(F?48:-7),hh,F?209:163],
            F?103:39,[-.115,F?-u*.76:0,0],F?18:11);
        }
        for(const a of signs) if(!day||a===-1)
          box('back',[a*x,440,0],[F?190:123,F?360:294,d-82],F?94:41,undefined,12);
      }
      if(!solo) for(const a of signs) {
        if(day&&a===1) continue;
        box(a===-1?'pillow':'cushion',[a*(w/2-328),595,-98],[365,363,155],73,[-.28,-a*.24,-a*.19],27);
      }
      if(day) post('pillow',[-x+113,537,-243],[-x+113,537,260],95);
    }
    if(kind==='chair'){
      if(B) {
        for(const a of signs){
          const x=218*a;
          tube('frame',[[x,15,-196],[x,15,155],[x,24,202],[x,73,211],[x,344,211],[x,398,196],
            [x,410,122],[x,410,-141],[x,420,-193],[x,477,-212],[x,821,-258]],14);
        }
        post('frame',[-218,15,-196],[218,15,-196],14);
        box('back',[0,716,-235],[476,190,54],23,[-.13,0,0],8);
      }else{
        feet(190,188,415,23);
        for(const a of signs) post('frame',[a*190,401,-188],[a*190,C?1010:785,-231],18);
        if(C){
          tube('frame',[[-290,990,-230],[-220,984,-230],[-92,1020,-230],[0,1024,-230],[92,1020,-230],[220,984,-230],[290,990,-230]],24);
          box('panel',[0,720,-209],[121,599,29],12,[-.079,0,0]);
          ball('trim',[0,875,-202],[34,34,8]);
          for(const a of signs){
            rod('frame',a*190,143,414,675,16);
            tube('frame',[[a*190,722,-211],[a*190,670,7],[a*190,678,196]],20);
          }
        }else if(F){
          for(const i of range(5)){
            const a=i-2;
            box('back',[a*91,656,-199+a*a*11],[132,446-a*a*24,105],52,[-.12,-a*.18,-a*.08],10);
          }
        }else box('frame',[0,739,-217],[504,165,61],28,[-.12,0,0]);
      }
      box('frame',[0,410,0],[467,34,449],14);
      box('seat',[0,451,5],[470,62,452],28,undefined,7);
      piping(0,450,5,470,453,34,'back');
    }
    if(['stool','stool_bar','bench'].includes(kind)){
      const bench=kind==='bench',bar=kind==='stool_bar',w=bench?1320:bar?387:442,h=bar?740:448;
      if(bench) {
        feet(570,147,306,27);
        box('frame',[0,316,0],[w,57,408],18);
        for(const i of range(F?6:2)){
          const n=F?6:2;
          box('seat',[(i-(n-1)/2)*w/n,391,0],[w/n-4,104,410],45,undefined,9);
        }
      } else {
        if(F&&!bar){
          turn('seat',[0,0,0],[[0,22],[170,22],[198,45],[211,142],[201,247],[163,328],[0,340]]);
          rod('trim',0,0,0,42,180);
        } else feet(w*.278,w*.278,h-100,19);
        if(bar) tube('trim',range(16).map(i=>[w*.42*Math.cos(i*Math.PI/8),251,w*.42*Math.sin(i*Math.PI/8)]),12,true);
        oval('frame',[0,h-109,0],w-46,49);
        oval('seat',[0,h-49,0],w,102,w,39);
        oval('trim',[0,h-89,0],w-21,8);
      }
    }
    const tables={coffee:[1190,594,394],coffee_round:[805,805,390],table_side:[461,461,529],
      table:[1760,868,752],table_round:[1180,1180,752],table_small:[780,750,749],desk:[1380,669,755],
      console:[1210,365,837],table_bar:[1470,512,1015],vanity:[1020,509,757]};
    if(kind in tables) {
      const [w,d,h]=tables[kind],side=kind==='table_side',round=side||kind.endsWith('round'),
        ellipse=round||(F&&['coffee','console','table_small'].includes(kind)),th=F?52:C?47:34;
      if(ellipse){
        oval('top',[0,h-th/2,0],w,th,d,th*.34);
        oval('trim',[0,h-th,0],w-38,12,d-38);
      }else{
        box('top',[0,h-th/2,0],[w,th,d],th*.36);
        box(C?'frame':'base',[0,h-th-9,0],[w-56,20,d-55],7);
      }
      if(round||F&&ellipse){
        const n=w/d>1.8?2:1;
        for(const a of n===1?[0]:signs){
          const x=a*w*.259,r=d*(side?.33:.29),k=h-th;
          if(B||M) {
            oval('base',[x,15,0],r*2,30);
            rod('frame',x,0,23,k,B?31:r*.72,B?31:r*.48);
            oval('frame',[x,k-18,0],r*1.45,38);
          }else if(F){
            turn('panel',[x,0,0],[[0,0],[r,0],[r,28],[r*.76,51],[r*.68,k*.8],[r,k],[0,k]]);
            radial(28,r*.73,(u,v)=>post('panel',[x+u,42,v],[x+u*.91,k*.84,v*.91],r*.073));
            rod('trim',x,0,15,31,r*1.02);
          }else{
            radial(4,r,(u,v)=>tube('frame',[[x+u,23,v],[x+u*.77,66,v*.77],[x+u*.71,k*.46,v*.71],[x+u,k*.78,v],[x+u*.92,k-14,v*.92]],23));
            for(const y of [k-19,k*.24]) oval('frame',[x,y,0],r*2.13,36);
          }
        }
      } else {
        const x=w/2-87,z=d/2-57;
        feet(x,z,h-th,kind==='table'?39:27);
        for(const a of signs){
          if(C){
            box('frame',[0,h-th-43,z*a],[w-171,81,32],8);
            box('panel',[0,h-th-57,z*a+14*a],[w-233,16,14],5);
            if(kind==='console') box('frame',[a*(w/2-20),h+19,0],[43,54,d],13,[0,0,-a*.19]);
          }
          if(B) post('frame',[-x,h-th-19,z*a],[x,h-th-19,z*a],14);
          if(F) {
            box('case',[a*x,h*.5,0],[68,h-th,d-112],31);
            for(const j of range(8)) rod('trim',a*x+32*a,(j-3.5)*(d-155)/7,55,h-th-20,5);
          }
        }
      }
      if(kind==='desk'||kind==='vanity'){
        for(const a of signs){
          const x=a*w*.186;
          box('case',[x,h-98,0],[w*.37,108,d-90],11);
          box('panel',[x,h-96,d/2-42],[w*.36,97,23],8);
          ball('handles',[x,h-96,d/2-22],[M?58:17,12,14]);
        }
        if(kind==='vanity'){
          for(const a of signs) rod('trim',a*145,-190,h-5,h+383,10);
          mirror(h+384,-182,289,289);
        }
      }
    }
    if(kind.startsWith('bed')){
      const w=kind==='bed'?1870:1110,x=w/2-46;
      feet(x-32,951,226,39);
      box('frame',[0,245,0],[w,152,2140],30);
      box('mattress',[0,398,22],[w-57,207,1955],59,undefined,13);
      piping(0,460,22,w-63,1949,68,'mattress');
      if(C){
        const high=kind==='bed',h=high?1940:980;
        lattice(0,673,-1014,w-78,701);
        for(const a of signs){
          for(const b of signs) rod('frame',x*a,1014*b,0,high?h:b===-1?h:549,32);
          if(high){
            lattice(0,h-121,1014*a,w-82,223);
            box('frame',[x*a,h,0],[61,81,2100]);
            box('frame',[x*a,h-227,0],[38,37,2040]);
            tube('frame',[[x*a,1400,1014],[x*a,1580,968],[x*a,1680,778],[x*a,1700,614]],19);
          }
          box('frame',[x*a,538,-685],[49,43,660]);
          rod('frame',x*a,-370,287,555,22);
        }
      }else{
        const n=F?Math.round(w/228):B?3:2;
        if(B) tube('frame',[[-x,240,-1016],[-x,937,-1016],[-x+25,1022,-1016],[-x+137,1030,-1016],[x-137,1030,-1016],[x-25,1022,-1016],[x,937,-1016],[x,240,-1016]],23);
        for(const j of range(n)){
          const t=(j+.5)/n-.5,h=F?941-t*t*893:728;
          box(M?'frame':'back',[t*(w-65),261+h/2,-1007],[(w-65)/n+(F?16:-9),h,F?171:102],F?84:29);
        }
      }
      const n=w>1300?2:1;
      for(const i of range(n)) for(const l of [0,1]) box(l?'pillow':'cushion',[((i+.5)/n-.5)*w,607+l*26,-662+l*199],
        [l?527:742,l?157:204,l?343:441],74,[.36,0,i?.035:-.035],30);
      box('cushion',[0,522,386],[w+9,129,1338],62,undefined,25);
      box('mattress',[0,599,-177],[w+7,64,251],31,undefined,14);
      box('blanket',[0,591,705],[w+28,68,392],32,undefined,21);
      for(const a of signs) box('blanket',[a*(w/2-6),469,705],[52,251,387],25);
    }
    const cabinets={night:[501,418,533,1,2],cabinet:[1510,440,842,4,1],tvunit:[1920,422,497,4,1],
      wardrobe:[1580,616,2130,3,1],dresser:[912,472,1103,C?3:1,4]};
    if(kind in cabinets) {
      const [w,d,h,cols,rows]=cabinets[kind],low=kind==='night'||kind==='tvunit',base=low?113:151;
      feet(w/2-64,d/2-67,base+5,23);
      box('case',[0,(base+h)/2,-17],[w-22,h-base,d-34],F?29:10);
      box('top',[0,h-10,0],[w,32,d+7],13);
      const a=(w-51)/cols,b=(h-base-62)/rows,z=d/2-18;
      for(const j of range(rows)) for(const i of range(cols)){
        const x=a*(i-(cols-1)/2),y=h-39-(j+.5)*b;
        box(B&&(i+j)%3===1?'top':B&&(i+j)%3===2?'accent':'panel',[x,y,z],[a-6,b-8,37],F?17:6);
        if(F||C){
          for(const t of signs){
            box(F?'top':'frame',[x+t*(a/2-31),y,z+18],[12,b-55,14],5);
            box(F?'top':'frame',[x,y+t*(b/2-31),z+18],[a-55,12,14],5);
          }
          if(F&&low) for(const k of range(13)) rod('top',x+(k-6)*(a-99)/12,z+17,y-b/2+44,y+b/2-44,7);
        }
        const u=x+(rows===1?(i%2?-1:1)*(a/2-65):0);
        if(C){
          ball('handles',[u,y,z+22],[32,36,6]);
          tube('handles',range(12).map(k=>[u+19*Math.cos(k*Math.PI/6),y-17+19*Math.sin(k*Math.PI/6),z+39]),4,true);
          ball('handles',[u,y,z+31],[9,9,13]);
        }else if(M) box('base',[x,y+b/2-15,z+17],[a-13,14,10],3);
        else ball('handles',[u,y,z+27],[17,17,17]);
      }
    }
    if(kind.startsWith('shelf')){
      const low=kind==='shelf_low',w=low?1290:1050,h=low?854:1870,n=low?2:5;
      for(const a of signs) for(const b of signs) rod('frame',a*(w/2-32),b*156,0,h,B?14:23);
      for(const i of range(n+1)){
        const y=91+(h-110)*i/n;
        box('shelf',[0,y,0],[w,38,358],14);
        if(i===n) break;
        const k=(h-110)/n;
        box(B?'panel':'frame',[(i%2?1:-1)*w*.166,y+k/2,0],[27,k,323],8);
        if(C) {
          box('frame',[0,y+k*.48,0],[w*.34,21,314]);
          box('frame',[(i%2?-1:1)*w*.166,y+k*.73,0],[19,k*.5,314]);
        }
        if(B&&i%2===0) box(i===2?'accent':'base',[-w*.33,y+k/2,-153],[w*.3,k-38,19]);
      }
      if(F) for(const v of signs) tube('frame',range(21).map(i=>[(w/2-32)*Math.cos(i*Math.PI/20),h+242*Math.sin(i*Math.PI/20),v*156]),24);
    }
    if(kind.startsWith('lamp')){
      const arc=kind==='lamp_arc',x=arc?-229:0,u=-x,h=arc?1320:1502;
      oval('base',[x,21,0],365,42);
      oval('trim',[x,44,0],277,13);
      rod('frame',x,0,44,arc?1140:h,B?13:21);
      if(arc) tube('frame',[[x,1100,0],[x,1440,0],[x+51,1580,0],[u-104,1580,0],[u,1526,0],[u,h+48,0]],15);
      if(C){
        box('shade',[u,h,0],[277,362,277],12);
        for(const a of signs){
          box('frame',[u,h+a*183,0],[332,34,332],8);
          for(const b of signs) rod('frame',u+a*138,b*138,h-177,h+177,12);
          for(const j of range(6)) rod('frame',u+(j-2.5)*43,a*139,h-177,h+177,4);
        }
      }else if(B){
        ball('shade',[u,h,0],[167,167,167]);
        oval('panel',[u,h+(arc?108:-108),0],270,62,270,29);
      }else{
        const r=F?237:204;
        rod('shade',u,0,h-148,h+147,r,r*.64);
        if(F) radial(52,r,(a,b)=>post('shade',[u+a,h-147,b],[u+a*.64,h+147,b*.64],9,6,10));
        for(const t of signs) oval('trim',[u,h+t*148,0],t>0?r*1.34:r*2.06,11);
      }
    }
    if(kind==='screen'){
      for(const i of [-1,0,1]){
        const x=i*501,h=F?1508:1734;
        for(const a of signs) {
          box('frame',[x+a*238,h/2,0],[23,h,48]);
          box('frame',[x+a*211,22,0],[60,44,360],11);
        }
        if(C) for(const k of range(4)) lattice(x,273+k*409,0,464,389);
        else if(M) for(const k of range(10)) box('frame',[x+(k-4.5)*46,891,0],[24,1654,49]);
        else {
          box(i===0?'panel':i===1?'shade':'accent',[x,h/2+36,0],[461,h-72,36],10);
          if(F) {
            ball(i===0?'panel':i===1?'shade':'accent',[x,h-12,0],[231,250,17]);
            tube('frame',range(21).map(j=>[x+238*Math.cos(j*Math.PI/20),h+251*Math.sin(j*Math.PI/20),0]),13);
          }
        }
        for(const y of [71,h-9]) box('frame',[x,y,0],[488,25,45]);
      }
    }
    if(kind==='mirror'){
      if(C){
        box('frame',[0,935,0],[586,1530,59],27);
        box('glass',[0,935,27],[515,1446,18],9);
        for(const a of signs) for(const b of signs){
          box('trim',[a*239,935+b*720,40],[97,17,8],3);
          box('trim',[a*274,935+b*689,40],[16,82,8],3);
        }
        lattice(0,1800,0,546,160);
      }else if(M){
        box('frame',[0,935,0],[599,1612,61],27);
        box('glass',[0,935,31],[573,1585,12],6);
      }else mirror(947,0,281,765);
      for(const a of signs){
        rod('frame',a*327,0,18,1090,19);
        box('base',[a*327,21,0],[64,42,412],18);
      }
      post('trim',[-351,950,-2],[351,950,-2],14);
      box('frame',[0,107,0],[670,35,53]);
    }
    if(kind==='rack'){
      if(C){
        for(const a of signs){
          box('frame',[a*488,32,0],[90,64,461],14);
          rod('frame',a*488,0,48,1588,30);
        }
        lattice(0,395,0,970,386);
        tube('frame',[[-637,1611,0],[-521,1578,0],[521,1578,0],[637,1611,0]],25);
      }else{
        oval('base',[0,23,0],465,46);
        rod('frame',0,0,41,1755,32,19);
        radial(7,226,(x,z,i)=>{
          const y=1528-i*77;
          post('frame',[0,y,0],[x,y+160,z],14);
          ball(B?['panel','accent','base'][i%3]:'trim',[x,y+160,z],[33,33,33]);
        });
      }
    }
    const model=exportAsset(out+'/'+id+'.glb',id,colors);
    pieces.push({id,style,name:names[index],...model,url:'/furniture/'+id+'.glb',preview:'/furniture/'+id+'.jpg'});
  }
  sets.push(...arrange(s,style,pieces));
}
for(const [name,list] of Object.entries({pieces,sets}))
  writeFileSync('apps/web/src/furniture-'+name+'.json','[\n'+list.map(v=>'  '+JSON.stringify(v)).join(',\n')+'\n]\n');
