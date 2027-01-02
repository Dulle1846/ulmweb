// Kings & Cards illustrated atlas surface renderer.
// Rebuilt around the project's complete biome identity registry. Each material
// has its own painted ground grammar; this is not a generic texture stamp.
const PALETTES = Object.freeze({
  water: ["#315e70","#83a9aa","#173f52","#d5e2d5"],
  beach: ["#cdb985","#ead9aa","#9b8254","#f1e7c7"],
  snow: ["#dce7e9","#f6f8f3","#93aab6","#ffffff"],
  rock: ["#8e897e","#c1b9a8","#4f5655","#d8d0bc"],
  tundra: ["#9da88d","#d0d0b4","#657467","#e5dfc2"],
  taiga: ["#48654f","#8ba17c","#263e38","#c0c79b"],
  swamp: ["#667a59","#a1aa7d","#3b5549","#d0c995"],
  desert: ["#c4a66e","#ead39c","#8c7048","#f4e0b0"],
  steppe: ["#aa9b68","#d5c28b","#6d6947","#eee0ac"],
  meadow: ["#82965d","#b8bd7d","#4e673e","#e8dfaa"],
  forest: ["#526d4d","#91a16b","#2d4939","#c5c58b"],
  "dense-forest": ["#304b3d","#66815a","#1c332d","#a5ad78"],
});
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const TAU=Math.PI*2;
function unit(seed,salt=0){
  let v=(Number(seed)>>>0)^Math.imul((Number(salt)|0)+1,0x9e3779b1);
  v=Math.imul(v^(v>>>16),0x7feb352d); v=Math.imul(v^(v>>>15),0x846ca68b);
  return ((v^(v>>>16))>>>0)/4294967296;
}
function rgba(hex,alpha){
  const n=hex.replace("#","");
  return "rgba("+parseInt(n.slice(0,2),16)+","+parseInt(n.slice(2,4),16)+","+parseInt(n.slice(4,6),16)+","+alpha+")";
}
export function mapPigmentMaterial(height,moisture,temperature,seaLevel=0.33){
  const h=Number(height),m=Number(moisture),t=Number(temperature),sea=Number(seaLevel);
  if(!Number.isFinite(h)||!Number.isFinite(m)||!Number.isFinite(t))return "meadow";
  if(h<sea)return "water";
  if(t<0.18)return "snow";
  if(h>0.86)return "rock";
  if(m>0.84&&h<sea+0.15)return "swamp";
  if(m<0.22&&t>0.55)return "desert";
  if(m<0.38&&t>0.45)return "steppe";
  if(t<0.3)return "tundra";
  if(m>0.72&&t<0.52)return "taiga";
  if(m>0.68)return "forest";
  return "meadow";
}
function wash(ctx,cx,cy,rx,ry,seed,fill,ink,width,variant=0){
  ctx.beginPath();
  const count=9;
  for(let i=0;i<count;i++){
    const a=TAU*i/count, b=TAU*(i+1)/count;
    const r=0.72+unit(seed,variant+i)*0.48, nr=0.72+unit(seed,variant+(i+1)%count)*0.48;
    const x=cx+Math.cos(a)*rx*r,y=cy+Math.sin(a)*ry*r;
    const nx=cx+Math.cos(b)*rx*nr,ny=cy+Math.sin(b)*ry*nr;
    if(i===0)ctx.moveTo(x,y);
    ctx.quadraticCurveTo(x+Math.cos(a+0.5)*rx*0.22,y+Math.sin(a+0.5)*ry*0.22,(x+nx)*0.5,(y+ny)*0.5);
  }
  ctx.closePath();ctx.fillStyle=fill;ctx.fill();
  if(ink){ctx.strokeStyle=ink;ctx.lineWidth=width;ctx.stroke();}
}
function stroke(ctx,points,color,width){
  ctx.beginPath();ctx.moveTo(points[0][0],points[0][1]);
  for(let i=1;i<points.length;i++)ctx.quadraticCurveTo(points[i][0],points[i][1],points[i][0],points[i][1]);
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
}
function grassTuft(ctx,x,y,s,ink,light,seed,count=4){
  for(let i=0;i<count;i++){
    const dx=(unit(seed,i*3)-0.5)*s*0.22, h=s*(0.10+unit(seed,i*3+1)*0.14);
    stroke(ctx,[[x+dx,y],[x+dx+(unit(seed,i*3+2)-0.5)*h*0.5,y-h*0.55],[x+dx+(unit(seed,i*3+2)-0.5)*h,y-h]],i%3===0?light:ink,Math.max(0.7,s*0.012));
  }
}
function drawWater(ctx,x,y,s,seed,p){
  // Open, unoutlined water: long directional strokes and occasional foam.
  const direction=unit(seed,1)*0.35-0.17;
  for(let i=0;i<5;i++){
    const yy=y+s*(0.16+i*0.15+unit(seed,10+i)*0.035);
    const xx=x+s*(0.08+unit(seed,20+i)*0.28),w=s*(0.24+unit(seed,30+i)*0.38);
    stroke(ctx,[[xx,yy],[xx+w*.32,yy+direction*s*.025],[xx+w*.68,yy-direction*s*.018],[xx+w,yy]],rgba(p[3],0.42+unit(seed,40+i)*0.2),Math.max(.7,s*.014));
  }
  if(unit(seed,51)>.58){ctx.fillStyle=rgba(p[1],.28);ctx.beginPath();ctx.ellipse(x+s*.72,y+s*.27,s*.09,s*.025,-.12,0,TAU);ctx.fill();}
}
function drawBeach(ctx,x,y,s,seed,p){
  wash(ctx,x+s*.5,y+s*.5,s*.42,s*.28,seed,rgba(p[1],.20),null,0,4);
  for(let i=0;i<5;i++){
    const yy=y+s*(.18+i*.13),xx=x+s*(.06+unit(seed,10+i)*.15),w=s*(.38+unit(seed,20+i)*.35);
    stroke(ctx,[[xx,yy],[xx+w*.3,yy-s*.025],[xx+w*.68,yy+s*.015],[xx+w,yy-s*.012]],rgba(p[2],.32),Math.max(.7,s*.012));
  }
  for(let i=0;i<3;i++){const dx=x+s*(.2+unit(seed,40+i)*.6),dy=y+s*(.2+unit(seed,50+i)*.6);ctx.fillStyle=rgba(p[3],.48);ctx.beginPath();ctx.ellipse(dx,dy,s*.018,s*.012,unit(seed,60+i),0,TAU);ctx.fill();}
}
function drawSnow(ctx,x,y,s,seed,p){
  wash(ctx,x+s*.5,y+s*.48,s*.43,s*.30,seed,rgba(p[1],.22),rgba(p[2],.15),Math.max(.6,s*.009));
  for(let i=0;i<4;i++){const yy=y+s*(.24+i*.15),xx=x+s*(.08+unit(seed,10+i)*.18),w=s*(.36+unit(seed,20+i)*.32);stroke(ctx,[[xx,yy],[xx+w*.4,yy-s*.035],[xx+w*.7,yy-s*.01],[xx+w,yy-s*.045]],rgba(p[3],.72),Math.max(1,s*.022));}
  if(unit(seed,33)>.42){const xx=x+s*(.25+unit(seed,34)*.5),yy=y+s*(.25+unit(seed,35)*.5);stroke(ctx,[[xx,yy],[xx+s*.05,yy+s*.04],[xx+s*.1,yy+s*.03]],rgba(p[2],.38),Math.max(.7,s*.012));}
}
function drawRock(ctx,x,y,s,seed,p){
  for(let i=0;i<3;i++){const cx=x+s*(.25+unit(seed,10+i)*.5),cy=y+s*(.25+unit(seed,20+i)*.5),rx=s*(.12+unit(seed,30+i)*.1),ry=rx*.52;wash(ctx,cx,cy,rx,ry,seed+i,rgba(p[1],.18),rgba(p[2],.48),Math.max(.8,s*.014),i*7);}
  for(let i=0;i<6;i++){const xx=x+s*(.12+unit(seed,40+i)*.75),yy=y+s*(.12+unit(seed,50+i)*.75),len=s*(.07+unit(seed,60+i)*.1);stroke(ctx,[[xx,yy],[xx+len*.35,yy-len*.18],[xx+len,yy-len*.38]],rgba(p[2],.52),Math.max(.7,s*.012));}
  for(let i=0;i<4;i++){const xx=x+s*(.18+unit(seed,70+i)*.65),yy=y+s*(.2+unit(seed,80+i)*.6);stroke(ctx,[[xx,yy],[xx+s*.035,yy-s*.045],[xx+s*.07,yy-s*.055]],rgba(p[3],.46),Math.max(.7,s*.01));}
}
function drawTundra(ctx,x,y,s,seed,p){
  for(let i=0;i<4;i++){const cx=x+s*(.15+unit(seed,10+i)*.7),cy=y+s*(.18+unit(seed,20+i)*.64),r=s*(.055+unit(seed,30+i)*.055);wash(ctx,cx,cy,r*1.5,r,seed+i,rgba(p[1],.24),rgba(p[2],.25),Math.max(.7,s*.01),i*3);}
  for(let i=0;i<5;i++){const xx=x+s*(.1+unit(seed,40+i)*.8),yy=y+s*(.2+unit(seed,50+i)*.65);stroke(ctx,[[xx,yy],[xx+s*.04,yy-s*.04],[xx+s*.075,yy-s*.025]],rgba(p[3],.5),Math.max(.7,s*.011));}
}
function drawTaiga(ctx,x,y,s,seed,p){
  wash(ctx,x+s*.5,y+s*.52,s*.42,s*.32,seed,rgba(p[2],.12),null,0,7);
  for(let i=0;i<5;i++){const xx=x+s*(.1+unit(seed,10+i)*.8),yy=y+s*(.25+unit(seed,20+i)*.55);grassTuft(ctx,xx,yy,s,rgba(p[2],.62),rgba(p[3],.48),seed+i,5);}
  for(let i=0;i<7;i++){const xx=x+s*(.12+unit(seed,40+i)*.76),yy=y+s*(.2+unit(seed,50+i)*.65);ctx.fillStyle=rgba(p[3],.34);ctx.beginPath();ctx.ellipse(xx,yy,s*.025,s*.012,unit(seed,i),0,TAU);ctx.fill();}
}
function drawSwamp(ctx,x,y,s,seed,p){
  for(let i=0;i<3;i++){const cx=x+s*(.22+unit(seed,10+i)*.56),cy=y+s*(.25+unit(seed,20+i)*.5);ctx.fillStyle=rgba(p[2],.22);ctx.beginPath();ctx.ellipse(cx,cy,s*.13,s*.055,unit(seed,30+i),0,TAU);ctx.fill();stroke(ctx,[[cx-s*.08,cy],[cx,cy-s*.025],[cx+s*.08,cy]],rgba(p[3],.44),Math.max(.7,s*.012));}
  for(let i=0;i<7;i++){const xx=x+s*(.1+unit(seed,40+i)*.8),yy=y+s*(.28+unit(seed,50+i)*.55),h=s*(.08+unit(seed,60+i)*.1);stroke(ctx,[[xx,yy],[xx-s*.01,yy-h*.5],[xx+s*.015,yy-h]],rgba(p[2],.7),Math.max(.8,s*.014));}
}
function drawDesert(ctx,x,y,s,seed,p){
  wash(ctx,x+s*.5,y+s*.5,s*.44,s*.3,seed,rgba(p[1],.22),null,0,5);
  for(let i=0;i<6;i++){const xx=x+s*(.04+unit(seed,10+i)*.22),yy=y+s*(.16+i*.12),w=s*(.4+unit(seed,20+i)*.45);stroke(ctx,[[xx,yy],[xx+w*.25,yy-s*.04],[xx+w*.6,yy-s*.025],[xx+w,yy-s*.055]],rgba(p[2],.34),Math.max(.7,s*.012));}
  if(unit(seed,31)>.52){const xx=x+s*(.3+unit(seed,32)*.4),yy=y+s*(.25+unit(seed,33)*.5);for(let i=0;i<3;i++)stroke(ctx,[[xx,yy+i*s*.025],[xx+s*.035,yy+i*s*.025-s*.012],[xx+s*.07,yy+i*s*.025]],rgba(p[2],.42),Math.max(.6,s*.009));}
}
function drawSteppe(ctx,x,y,s,seed,p){
  for(let i=0;i<7;i++){const xx=x+s*(.08+unit(seed,10+i)*.84),yy=y+s*(.35+unit(seed,20+i)*.48);grassTuft(ctx,xx,yy,s,rgba(p[2],.58),rgba(p[3],.62),seed+i,3);}
  for(let i=0;i<3;i++){const xx=x+s*(.18+unit(seed,40+i)*.65),yy=y+s*(.2+unit(seed,50+i)*.6);ctx.fillStyle=rgba(p[3],.58);ctx.beginPath();ctx.arc(xx,yy,Math.max(.7,s*.012),0,TAU);ctx.fill();}
}
function drawMeadow(ctx,x,y,s,seed,p){
  for(let i=0;i<5;i++){const xx=x+s*(.1+unit(seed,10+i)*.8),yy=y+s*(.3+unit(seed,20+i)*.5);grassTuft(ctx,xx,yy,s,rgba(p[2],.64),rgba(p[3],.66),seed+i,4);}
  for(let i=0;i<3;i++){const xx=x+s*(.2+unit(seed,40+i)*.6),yy=y+s*(.2+unit(seed,50+i)*.6);ctx.fillStyle=rgba(p[3],.76);ctx.beginPath();ctx.arc(xx,yy,Math.max(1,s*.022),0,TAU);ctx.fill();ctx.strokeStyle=rgba(p[2],.55);ctx.lineWidth=Math.max(.6,s*.009);ctx.beginPath();ctx.moveTo(xx,yy+s*.018);ctx.lineTo(xx,yy+s*.065);ctx.stroke();}
}
function drawForest(ctx,x,y,s,seed,p){
  wash(ctx,x+s*.5,y+s*.5,s*.46,s*.34,seed,rgba(p[2],.20),rgba(p[2],.18),Math.max(.7,s*.01),9);
  for(let i=0;i<6;i++){const xx=x+s*(.1+unit(seed,10+i)*.8),yy=y+s*(.25+unit(seed,20+i)*.5),r=s*(.035+unit(seed,30+i)*.025);wash(ctx,xx,yy,r*1.5,r,seed+i,rgba(p[1],.22),rgba(p[2],.38),Math.max(.7,s*.01),i*4);}
  for(let i=0;i<5;i++){const xx=x+s*(.1+unit(seed,40+i)*.8),yy=y+s*(.2+unit(seed,50+i)*.6);stroke(ctx,[[xx,yy],[xx-s*.02,yy-s*.045],[xx+s*.015,yy-s*.085]],rgba(p[3],.48),Math.max(.7,s*.012));}
}
function drawDenseForest(ctx,x,y,s,seed,p){
  // Deep, layered canopy shadow, broadleaf litter and fern-like understory.
  wash(ctx,x+s*.5,y+s*.5,s*.52,s*.38,seed,rgba(p[2],.28),rgba(p[2],.34),Math.max(.8,s*.012),11);
  for(let i=0;i<10;i++){const a=unit(seed,20+i)*TAU,rr=s*(.12+unit(seed,40+i)*.34),xx=x+s*.5+Math.cos(a)*rr,yy=y+s*.5+Math.sin(a)*rr*.68,rx=s*(.035+unit(seed,60+i)*.025);wash(ctx,xx,yy,rx*1.8,rx,seed+i,rgba(p[1],.20),rgba(p[2],.48),Math.max(.7,s*.01),i*5);}
  for(let i=0;i<8;i++){const xx=x+s*(.08+unit(seed,80+i)*.84),yy=y+s*(.38+unit(seed,100+i)*.48),h=s*(.07+unit(seed,120+i)*.08);stroke(ctx,[[xx,yy],[xx-s*.025,yy-h*.42],[xx,yy-h],[xx+s*.03,yy-h*.52],[xx+s*.06,yy-h*.82]],rgba(p[3],.42),Math.max(.7,s*.012));}
}
const DRAW={water:drawWater,beach:drawBeach,snow:drawSnow,rock:drawRock,tundra:drawTundra,taiga:drawTaiga,swamp:drawSwamp,desert:drawDesert,steppe:drawSteppe,meadow:drawMeadow,forest:drawForest,"dense-forest":drawDenseForest};
export function drawMapPigment(ctx,px,py,cellPx,seed,material,zoom=1,seasonIndex=1){
  if(!ctx||!(cellPx>=18)||!(zoom>=.62))return false;
  const key=DRAW[material]?material:"meadow",p=PALETTES[key],s=cellPx;
  ctx.save();
  try{
    ctx.lineCap="round";ctx.lineJoin="round";
    // A broad, translucent, irregular underpainting ties the pen details into
    // the existing terrain pigment instead of floating above it as stickers.
    if(key!=="water"){
      const cx=px+s*(.48+(unit(seed,1)-.5)*.24),cy=py+s*(.5+(unit(seed,2)-.5)*.20);
      // The washes deliberately overhang tile bounds and overlap neighbours.
      // This suppresses the old checkerboard/tile-stamp read and builds one
      // continuous painted landmass from irregular translucent pigment pools.
      wash(ctx,cx,cy,s*.68,s*.48,seed,rgba(p[0],.12),rgba(p[2],.20),Math.max(.7,s*.010),0);
      wash(ctx,cx+s*(unit(seed,3)-.5)*.34,cy+s*(unit(seed,4)-.5)*.28,s*.49,s*.36,seed+7,rgba(p[1],.13),null,0,12);
      wash(ctx,cx-s*(unit(seed,5)-.5)*.30,cy+s*(unit(seed,6)-.5)*.24,s*.37,s*.29,seed+13,rgba(p[0],.085),null,0,24);
      if(seasonIndex===2&&key!=="snow")wash(ctx,cx+s*.08,cy-s*.04,s*.42,s*.29,seed+19,rgba("#b87b42",.075),null,0,32);
      DRAW[key](ctx,px,py,s,seed,p);
    }else DRAW.water(ctx,px,py,s,seed,p);
  }finally{ctx.restore();}
  return true;
}

const SPECIAL_PALETTES = Object.freeze({
  "enchanted-wood": ["#456b57","#a1c99b","#27483c","#d1d9a1"],
  "crystal-land": ["#8eb4c6","#e0f0f3","#527b91","#d8ffff"],
  "fungal-wilds": ["#66516f","#b69bc2","#3e334b","#f1c5d8"],
  "blighted-land": ["#68644f","#9a916b","#3f4338","#c2a16b"],
  "glass-desert": ["#c4b38d","#f0e2bd","#8d8065","#c6e7dc"],
  "mist-moor": ["#71847a","#b5c3b4","#465b53","#d3d5c6"],
  "ash-shadow": ["#514d4a","#8a8175","#302d2b","#d47b51"],
  "hollow-depths": ["#484750","#898391","#292a33","#d6b77a"],
  "magic-mountains": ["#626b86","#b5b4d2","#3d455f","#d8c6f5"],
});
export function drawSpecialBiomePigment(ctx,cx,cy,radius,family,seed,zoom=1){
  const p=SPECIAL_PALETTES[family];
  if(!ctx||!p||!(radius>=12)||!(zoom>=.62))return false;
  const r=radius,ink=rgba(p[2],.54),light=rgba(p[3],.62);
  ctx.save();
  try{
    ctx.lineCap="round";ctx.lineJoin="round";
    wash(ctx,cx,cy,r*.98,r*.66,seed,rgba(p[0],.16),rgba(p[2],.18),Math.max(.7,r*.006),4);
    wash(ctx,cx+r*(unit(seed,1)-.5)*.24,cy+r*(unit(seed,2)-.5)*.2,r*.66,r*.44,seed+7,rgba(p[1],.13),null,0,15);
    if(family==="enchanted-wood"){
      for(let i=0;i<18;i++){const a=unit(seed,10+i)*TAU,rr=r*(.18+unit(seed,30+i)*.72),x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr*.68;ctx.fillStyle=i%3?rgba(p[3],.42):rgba(p[1],.5);ctx.beginPath();ctx.ellipse(x,y,r*.018,r*.032,a,0,TAU);ctx.fill();}
      for(let i=0;i<5;i++){const x=cx+(unit(seed,50+i)-.5)*r*1.3,y=cy+(unit(seed,60+i)-.5)*r*.8;stroke(ctx,[[x,y],[x+r*.05,y-r*.05],[x+r*.1,y-r*.02]],ink,Math.max(.7,r*.008));}
    }else if(family==="crystal-land"||family==="glass-desert"||family==="magic-mountains"){
      const count=family==="glass-desert"?9:12;
      for(let i=0;i<count;i++){const a=unit(seed,70+i)*TAU,rr=r*(.2+unit(seed,90+i)*.62),x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr*.64,len=r*(.07+unit(seed,110+i)*.12);stroke(ctx,[[x-len*.35,y+len*.35],[x,y-len*.55],[x+len*.45,y+len*.3]],light,Math.max(.7,r*.009));stroke(ctx,[[x,y-len*.55],[x+len*.08,y+len*.18]],ink,Math.max(.6,r*.006));}
      for(let i=0;i<4;i++){const x=cx+(unit(seed,130+i)-.5)*r,y=cy+(unit(seed,140+i)-.5)*r*.6;ctx.fillStyle=rgba(p[3],.34);ctx.beginPath();ctx.arc(x,y,r*.025,0,TAU);ctx.fill();}
    }else if(family==="fungal-wilds"){
      for(let i=0;i<11;i++){const a=unit(seed,150+i)*TAU,rr=r*(.16+unit(seed,170+i)*.68),x=cx+Math.cos(a)*rr,y=cy+Math.sin(a)*rr*.66,cap=r*(.035+unit(seed,190+i)*.045);ctx.fillStyle=rgba(p[1],.48);ctx.beginPath();ctx.ellipse(x,y,cap,cap*.62,unit(seed,210+i),Math.PI,TAU);ctx.fill();stroke(ctx,[[x-cap,y],[x,y+cap*.9],[x+cap*.35,y+cap]],ink,Math.max(.7,r*.008));}
      for(let i=0;i<15;i++){const x=cx+(unit(seed,230+i)-.5)*r*1.7,y=cy+(unit(seed,250+i)-.5)*r;ctx.fillStyle=rgba(p[3],.55);ctx.beginPath();ctx.arc(x,y,r*.009,0,TAU);ctx.fill();}
    }else if(family==="blighted-land"||family==="ash-shadow"){
      for(let i=0;i<13;i++){const x=cx+(unit(seed,270+i)-.5)*r*1.65,y=cy+(unit(seed,290+i)-.5)*r*.95,len=r*(.08+unit(seed,310+i)*.16);stroke(ctx,[[x,y],[x+len*.28,y-len*.16],[x+len*.55,y+len*.06],[x+len,y-len*.22]],ink,Math.max(.7,r*.01));}
      for(let i=0;i<8;i++){const x=cx+(unit(seed,330+i)-.5)*r*1.6,y=cy+(unit(seed,350+i)-.5)*r*.9;ctx.fillStyle=rgba(p[3],family==="ash-shadow" ? .55 : .25);ctx.beginPath();ctx.arc(x,y,r*(.008+unit(seed,370+i)*.012),0,TAU);ctx.fill();}
    }else if(family==="mist-moor"){
      for(let i=0;i<7;i++){const y=cy+(unit(seed,390+i)-.5)*r*.9,x=cx+(unit(seed,410+i)-.5)*r*.5,w=r*(.3+unit(seed,430+i)*.5);stroke(ctx,[[x-w,y],[x-w*.4,y-r*.035],[x+w*.25,y+r*.02],[x+w,y-r*.018]],rgba(p[3],.42),Math.max(1,r*.025));}
      for(let i=0;i<5;i++){const x=cx+(unit(seed,450+i)-.5)*r*1.2,y=cy+(unit(seed,470+i)-.5)*r*.75;ctx.fillStyle=rgba(p[2],.24);ctx.beginPath();ctx.ellipse(x,y,r*.1,r*.045,unit(seed,490+i),0,TAU);ctx.fill();}
    }else if(family==="hollow-depths"){
      for(let i=0;i<15;i++){const x=cx+(unit(seed,510+i)-.5)*r*1.7,y=cy+(unit(seed,530+i)-.5)*r,len=r*(.05+unit(seed,550+i)*.14);stroke(ctx,[[x,y],[x+len*.3,y-len*.35],[x+len,y-len*.1]],ink,Math.max(.7,r*.012));}
      for(let i=0;i<6;i++){const x=cx+(unit(seed,570+i)-.5)*r*1.3,y=cy+(unit(seed,590+i)-.5)*r*.75;ctx.fillStyle=light;ctx.beginPath();ctx.arc(x,y,r*.012,0,TAU);ctx.fill();}
    }
  }finally{ctx.restore();}
  return true;
}

export function mapPigmentPaletteNames(){return Object.keys(PALETTES);}
export function specialBiomePaletteNames(){return Object.keys(SPECIAL_PALETTES);}
