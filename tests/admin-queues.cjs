const assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const src=fs.readFileSync(require.resolve('../pb-admin.js'),'utf8');
const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)+1));
const {window:w}=new JSDOM('<main id="adminPage"></main>',{runScripts:'outside-only'});
const doc=w.document,el=id=>doc.getElementById(id);
w.currentUser={id:'staff',is_admin:true};
w.eval(part('function _pbInjectAdminMarkup','    async function loadVendorApplications')+
  part('const adminQueues=','// ── Price Mismatch Audit')+
  part('let reportTicket','async function _setContentReportStatus')+
  '\nwindow.refreshQueues=loadAdminQueues;window.refreshContent=loadContentReports;');
w._pbInjectAdminMarkup();
const log=[],counts={orders:1,card_reports:6,content_reports:2,listings:93,catalog_image_contributions:0};
let pause,fail=false;
w.sb={from(table){
  const call={table};log.push(call);
  return {
    select(col,opts){call.col=col;call.count=opts.count;return this},
    eq(k,v){call[k]=v;return this},
    order(col,opts){call.order=col;call.asc=opts.ascending;return this},
    limit(n){
      if(pause)return new Promise(resolve=>pause.push(resolve));
      if(fail && table==='orders')throw Error('timeout');
      if(n===80)return {data:[],count:0};
      return {count:counts[table],data:[{[call.col]:new Date(Date.now()-(table==='card_reports'?76:1)*3600000).toISOString()}]};
    }
  };
}};
(async()=>{
  pause=[];
  const slow=w.refreshQueues();
  assert.equal(pause.length,5);
  const release=pause;pause=null;
  await w.refreshQueues();
  release.forEach(resolve=>resolve({count:400,data:[]}));
  await slow;
  const buttons=[...el('ovModeration').querySelectorAll('button')];
  assert.equal(buttons.length,5);
  assert.equal(buttons[0].dataset.queue,'adminDisputesPanel');
  assert.equal(buttons[1].dataset.queue,'adminCardReportsList');
  assert.match(buttons[1].textContent,/3d ago/);
  assert.equal(buttons[4].dataset.queue,'adminSuspendedList');
  assert.match(el('queueStatus').textContent,/9 awaiting review/);
  assert(log.every(q=>q.asc && q.count==='exact' && q.col===q.order && q.status));
  fail=true;await w.refreshQueues();
  assert.match(el('queueStatus').textContent,/1 unavailable/);
  assert.match(el('ovModeration').textContent,/Unavailable/);
  fail=false;counts.orders=counts.card_reports=counts.content_reports=0;
  await w.refreshQueues();
  assert.match(el('queueStatus').textContent,/queues clear/);
  await w.refreshContent();
  assert.equal(log.at(-1).status,'open');assert.equal(log.at(-1).asc,true);
  el('reportView').value='recent';await w.refreshContent();
  assert.equal(log.at(-1).status,undefined);assert.equal(log.at(-1).asc,false);
  console.log('Queue age, parallel counts, stale responses, partial failures and report filters passed');
})().catch(e=>{console.error(e);process.exitCode=1});
