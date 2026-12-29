const sharp = require('sharp');
const fs = require('node:fs');
const path = require('node:path');
const {slots} = require('./binder-preview');
const font = fs.readFileSync(require.resolve('@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff'));
const svg = (w,h,body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);
const png = b => 'data:image/png;base64,'+b.toString('base64');

async function photo(src, signal) {
  if(!src) return;
  const url=new URL(src);
  if(url.protocol!=='https:' || url.origin!==new URL(process.env.SUPABASE_URL).origin ||
     !/^\/storage\/v1\/object\/public\/(card-photos|card-images|binder-covers)\//.test(url.pathname)) return;
  const small=url.href.replace(/\.(jpg|jpeg|png|webp)$/i,'-200.webp');
  for(const link of new Set(url.pathname.includes('/binder-covers/')?[url.href]:[small,url.href])){
    const res=await fetch(link,{redirect:'error',signal});
    const max=7*1024*1024;
    if(!res.ok || Number(res.headers.get('content-length'))>max ||
       !/^image\/(webp|jpeg|png|avif)/i.test(res.headers.get('content-type')||'')){
      await res.body?.cancel();continue;
    }
    let n=0;
    const chunks=[];
    for await(const chunk of res.body){
      n+=chunk.length;
      if(n>max)return;
      chunks.push(chunk);
    }
    const bytes=Buffer.concat(chunks);
    // Never pass SVG or HTML supplied by a user to an image renderer.
    if(bytes[0]===255 || bytes[0]===137 || bytes.toString('ascii',0,4)==='RIFF' ||
       bytes.toString('ascii',4,8)==='ftyp')return bytes;
  }
}

async function sheet(data) {
  const {cols}=data, gap=8;
  const w=Math.floor((386-(cols-1)*gap)/cols),h=Math.floor((531-(cols-1)*gap)/cols);
  const signal=AbortSignal.timeout(4500);
  const cache=new Map();
  const layers=await Promise.all(slots(data).map(async({src,pockets},i)=>{
    const x=i%cols,y=Math.floor(i/cols);
    let input;
    try {
      if(src&&!cache.has(src))cache.set(src,photo(src,signal));
      const bytes=src && await cache.get(src);
      if(bytes){
        const image=sharp(bytes,{limitInputPixels:26000000}).autoOrient();
        if(pockets){
          const ids=pockets.filter(n=>Number.isInteger(n)&&n>=0&&n<cols*cols);
          const xx=ids.map(n=>n%cols),yy=ids.map(n=>Math.floor(n/cols));
          const l=Math.min(...xx),t=Math.min(...yy);
          image.resize((Math.max(...xx)-l+1)*(w+gap)-gap,(Math.max(...yy)-t+1)*(h+gap)-gap)
            .extract({left:(x-l)*(w+gap),top:(y-t)*(h+gap),width:w,height:h});
        }else image.resize(w,h,{fit:'cover'});
        input=await image.composite([{input:svg(w,h,`<rect width="${w}" height="${h}" rx="7"/>`),blend:'dest-in'}]).png().toBuffer();
      }
    }catch(_){ /* Missing artwork keeps its pocket. */ }
    if(!input)input=svg(w,h,`<rect x="1" y="1" width="${w-2}" height="${h-2}" rx="8" fill="#10292e" stroke="#295254" stroke-width="2"/>
      <path transform="translate(${w/2},${h/2})" fill="#32615e" d="M0 -21L6 -6L20 0L6 6L0 21L-6 6L-20 0L-6 -6Z"/>`);
    return {input,left:67+x*(w+gap),top:21+y*(h+gap)};
  }));
  const hardware=[98,277,456].map(y=>`<circle cx="40" cy="${y}" r="12" fill="#041112" stroke="#669790" stroke-width="3"/><rect x="1" y="${y-7}" width="46" height="14" rx="7" fill="url(#metal)"/>`).join('');
  const frame=svg(478,581,`<defs><linearGradient id="metal" x2="0" y2="1"><stop stop-color="#669390"/><stop offset=".35" stop-color="#f4fff5"/><stop offset="1" stop-color="#4a6365"/></linearGradient></defs>
    <rect x="13" y="6" width="462" height="575" rx="26" fill="#072827"/>
    <rect x="13" y="2" width="462" height="570" rx="24" fill="#0b3939" stroke="#44c9ae" stroke-width="3"/>
    <rect x="22" y="10" width="445" height="553" rx="17" fill="none" stroke="#41a491" stroke-width="2" stroke-dasharray="6 6"/>
    <rect x="59" y="14" width="401" height="545" rx="12" fill="#031617"/>${hardware}`);
  const page=await sharp(frame).composite(layers).png().toBuffer();
  return sharp(page).rotate(4,{background:'#0000'}).png().toBuffer();
}

let backdrop;
async function scene(){
  const art=fs.readFileSync(path.join(process.cwd(),'pb-night.webp'));
  const city=await sharp(art).extract({left:0,top:500,width:941,height:650}).resize(1200,630,{position:'top'}).png().toBuffer();
  const logo=await sharp(art).extract({left:6,top:250,width:929,height:250}).resize(358).png().toBuffer();
  const moth=await sharp(fs.readFileSync(path.join(process.cwd(),'sprites/moth-rare-pull.webp'))).trim().resize(217,228,{fit:'inside'}).png().toBuffer();
  const shade=svg(1200,630,`<defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="#002127"/><stop offset=".58" stop-color="#001218" stop-opacity=".8"/><stop offset="1" stop-color="#001218" stop-opacity=".1"/></linearGradient></defs>
    <rect width="1200" height="630" fill="url(#fade)"/>
    <path fill="#ffb874" d="M569 76h5v8h8v5h-8v8h-5v-8h-8v-5h8zM493 146h5v5h-5zM443 60h4v4h-4z"/>
    <path fill="#ffb874" d="M472 82h12v7h8v9h6v19h-8v8h-22v-7h13v-7h6V96h-7v-7h-8z"/>`);
  return sharp(city).composite([{input:shade},{input:logo,left:59,top:48},{input:moth,left:415,top:373}]).png().toBuffer();
}

async function binderImage(data,h,ImageResponse){
  backdrop ||= scene().catch(e=>{backdrop=null;throw e});
  const [background,page]=await Promise.all([backdrop,sheet(data)]);
  const box=(style,...children)=>h('div',{style:{display:'flex',position:'absolute',...style}},...children);
  // Supply the PNG dimensions explicitly so Satori keeps the page within the card.
  const image=(bytes,left,top)=>h('img',{src:png(bytes),width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),style:{position:'absolute',left,top}});
  const name=data.title.trim().replace(/\s+/g,' ');
  const title=name.length>42 ? name.slice(0,41).replace(/\s+\S*$/,'')+'…' : name;
  const size=title.length<9?104:title.length<18?68:title.length<28?53:42;
  return new ImageResponse(h('div',{style:{display:'flex',width:1200,height:630,background:'#002127',fontFamily:'Space',color:'#fff8df'}},
    image(background,0,0),image(page,633,8),
    box({left:68,top:174,fontSize:32,color:'#56edcc'},data.handle.length>26 ? data.handle.slice(0,25)+'…' : data.handle),
    box({left:64,top:211,width:547,height:151,alignItems:'center',fontSize:size,lineHeight:1.03,overflow:'hidden',wordBreak:'break-word',lineClamp:2},title),
    box({left:69,top:363,fontSize:29,color:'#ffbe83'},[
      data.count!=null ? data.count.toLocaleString('en-US')+(data.count===1?' card':' cards'):null,
      data.paged===false ? 'Collection' : data.cols+' × '+data.cols+' binder'
    ].filter(Boolean).join('   ·   ')),
    box({left:68,top:461,fontSize:34,color:'#002327',background:'#58eacc',padding:'13px 27px',borderRadius:12},'Open binder', h('svg',{width:28,height:28,viewBox:'0 0 28 28',style:{marginLeft:20,marginTop:9}},
      h('path',{d:'M4 24L24 4M5 4H24V23',fill:'none',stroke:'#002327',strokeWidth:4}))),
    box({left:70,top:551,fontSize:24,letterSpacing:2,color:'#c6eae3'},'pathbinder.gg')
  ),{width:1200,height:630,fonts:[{name:'Space',data:font,weight:700}]});
}
module.exports={binderImage};
