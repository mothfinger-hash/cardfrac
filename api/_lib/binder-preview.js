// Use the public viewer's permissions. A malformed / mismatched binder link
// must never fall back to the owner's entire collection.
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// Same public, RLS-limited credentials as the browser. Never use a service key.
const publicOrigin = 'https://xjamytrhxeaynywcwfun.supabase.co';
const publishable = 'sb_publishable_HeBrC8k5nKaBmqA9qMn6-Q_YqL8OEBV';

async function read(table, query, count = false) {
  const base = (process.env.SUPABASE_URL || publicOrigin).replace(/\/+$/, '');
  const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY ||
    (base === publicOrigin ? publishable : null);
  if (!base || !key) return null;
  const headers = {apikey:key, Authorization:'Bearer '+key};
  if (count) headers.Prefer = 'count=exact';
  const res = await fetch(base+'/rest/v1/'+table+'?'+new URLSearchParams(query), {
    headers, signal:AbortSignal.timeout(3500)
  });
  if (!res.ok) return null;
  const total = res.headers.get('content-range')?.split('/')[1];
  return {rows:await res.json(), count: /^\d+$/.test(total) ? Number(total) : null};
}

async function preview(u, b, view, images=false) {
  if (!u || u.length>100 || (b && !uuid.test(b))) return null;
  const profile = (await read('public_profiles_display', {
    [uuid.test(u)?'id':'username']:'eq.'+u, select:'id,username',limit:1
  }))?.rows[0];
  if (!profile) return null;
  const cols = view==='1x1' ? 1 : view==='2x2' ? 2 : 3;
  const owner = 'eq.'+profile.id;
  const [meta,items] = await Promise.all([
    b && read('binders',{id:'eq.'+b,user_id:owner,select:images?'name,page_art':'name',limit:1}),
    read('collection_items',{user_id:owner,...(b?{binder_id:'eq.'+b}:{}),is_ghost:'eq.false',
      select:images?'card_image_url':'id',limit:images?cols*cols:1,
      ...(images?{order:'sort_order.asc.nullslast,created_at.asc'}:{})},true)
  ]);
  const binder = meta?.rows?.[0];
  if (b && !binder) return null;
  const paged = !!b && (!view || ['1x1','2x2','3x3'].includes(view));
  const art = paged && binder?.page_art?.[cols===3?'1':cols+'x'+cols+':1'];
  return {title:binder?.name || (b?'My binder':'Collection'),handle:profile.username?'@'+profile.username:'Collector',
    cols, paged, count:items?.count??null, art, cards:items?.rows || []};
}

function slots({art,cols,cards}) {
  const regions=Array.isArray(art?.regions)?art.regions:[];
  let next=0;
  return Array.from({length:cols*cols},(_,i)=>{
    const region=regions.find(r=>Array.isArray(r?.pockets)&&r.pockets.includes(i));
    if (region) return {src:region.url,pockets:region.pockets};
    if (Array.isArray(art?.blanks)&&art.blanks.includes(i))
      return {src:art.url,pockets:Array.from({length:cols*cols},(_,n)=>n)};
    return {src:cards[next++]?.card_image_url};
  });
}

module.exports={preview,slots};
