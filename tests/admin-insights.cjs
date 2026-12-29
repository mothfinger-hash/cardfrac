// Offline PostgreSQL contracts. No external accounts or network.
const {PGlite}=require('@electric-sql/pglite');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const db=new PGlite();
 const sql=fs.readFileSync(require.resolve('../SQL Migrations/migration_admin_insights.sql'),'utf8');
 const user='00000000-0000-0000-0000-000000000001',admin='00000000-0000-0000-0000-000000000002';
 await db.exec(`
 create role authenticated; create role anon; create schema auth;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
 create table profiles(id uuid primary key,created_at timestamptz,is_admin boolean);
 create table collection_items(user_id uuid,is_ghost boolean);
 insert into profiles values ('${user}',now(),false),('${admin}',now()-interval '31 days',true);
 insert into collection_items values ('${user}',true);`);
 await db.exec(sql);await db.exec(sql);
 const get=async(days=7)=>(await db.query('select pb_admin_insights('+days+') data')).rows[0].data;
 await db.exec('set role anon');
 await assert.rejects(get(),/permission denied/);
 await assert.rejects(db.exec("select pb_measure('visit')"),/permission denied/);
 await db.exec("set role authenticated;set app.uid='"+user+"'");
 await assert.rejects(get(),/admin only/);
 await assert.rejects(db.exec("select * from pb_activity_days"),/permission denied/);
 await assert.rejects(db.exec("select pb_measure('spread',9,10,2000)"),/check constraint/);
 await db.exec("select pb_measure('visit'),pb_measure('visit');select pb_measure('spread',9,6,2400,3,2);select pb_measure('spread');");
 await db.exec("set app.uid='"+admin+"'");
 const r=await get();
 assert.equal(r.signups,1);assert.equal(r.owners,0);assert.equal(r.dau,1);assert.equal(r.active,1);
 assert.equal(r.daily.length,7);assert.equal(r.daily[0].active,null);assert.equal(r.retention[1].eligible,0);
 assert.equal(r.scans[0].runs,1);assert.equal(r.scans[0].p95_ms,2400);assert.equal(r.scans[0].replacements,1);
 assert.ok(!JSON.stringify(r).includes(user));
 await assert.rejects(get(91),/invalid period/);
 await db.exec(`reset role;insert into collection_items values ('${user}',false);
 insert into pb_activity_days values ('${admin}',current_date-31),('${admin}',current_date-1);
 set role authenticated;`);
 const later=await get(30);
 assert.equal(later.retention[1].eligible,1);assert.equal(later.retention[1].returned,1);
 assert.equal(later.owners,1);assert.equal(later.mau,2);
 await db.close();
 console.log('Admin-only metrics, day deduplication, retention, activation and scan aggregation passed');
})().catch(e=>{console.error(e.message);process.exitCode=1});

// A 3×3 result produces one bounded payload without raw card or camera data.
{
 const vm=require('node:vm');
 const src=fs.readFileSync(require.resolve('../pb-app.js'),'utf8');
 const events=[];
 const context={currentUser:{id:'owner'},document:{addEventListener(){}},sb:{rpc(name,args){events.push({name,args});return {error:null}}}};
 vm.runInNewContext(src.slice(src.indexOf('var pbDayKey;'),src.indexOf('function updateAuthUI()')),context);
 context.pbVisitDay();context.pbVisitDay();
 assert.equal(events.length,1);
 context.pbScanStats('spread',[{_ocr:true,name:'Private'},{similarity:0.95},{_exact:true},...Array(6)],2410,'owner');
 context.pbScanStats('spread',[],0,'other');
 assert.equal(events.length,2);
 assert.deepEqual(JSON.parse(JSON.stringify(events[1])),{name:'pb_measure',args:{
   p_mode:'spread',p_slots:9,p_suggested:3,p_elapsed:2410,p_ocr:1,p_visual:1
 }});
}
