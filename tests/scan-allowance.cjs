const fs=require('node:fs'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync(require.resolve('../SQL Migrations/migration_shared_scan_allowances.sql'),'utf8');
(async()=>{
 const db=new PGlite(),user=randomUUID(),admin=randomUUID();
 await db.exec(`create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;
 create table profiles(id uuid primary key,subscription_tier text,is_admin boolean,is_deleted boolean default false,is_banned boolean default false);
 create table pb_staff_history(subject uuid,actor uuid,action text,detail text);
 insert into profiles values('${user}','free',false),('${admin}','shop',true);`);
 await db.exec(sql);await db.exec(sql);
 const as=uid=>db.exec("set role authenticated; set app.uid='"+uid+"'");
 const call=async(op='status',kind='scan',id=randomUUID(),target=user,n=0,month=null,used=null)=>
 (await db.query('select pb_scan_allowance($1,$2,$3,$4,$5,$6,$7,$8) data',[kind,op,target,id,n,'Test grant',month,used])).rows[0].data;
 await db.exec('set role anon');await assert.rejects(call(),/permission denied/);
 await as(user);const month=(await call()).period;
 await assert.rejects(call('status','scan',randomUUID(),admin),/Access denied/);
 await assert.rejects(call('bonus','scan',randomUUID(),user,20,month),/Access denied/);
 await assert.rejects(db.exec('select * from pb_scan_balances'),/permission denied/);
 assert.equal((await call('use','bulk')).accepted,false);
 const key=randomUUID();
 assert.equal((await call('use','scan',key)).remaining,99);
 assert.equal((await call('use','scan',key)).repeated,true);
 await db.exec(`reset role;update pb_scan_balances set used=99 where kind='scan';`);await as(user);
 const pair=await Promise.all([call('use'),call('use')]);
 assert.equal(pair.filter(r=>r.accepted).length,1);
 await as(admin);const grant=randomUUID();
 assert.equal((await call('promo','scan',grant,user,25,month)).remaining,25);
 assert.equal((await call('promo','scan',grant,user,25,month)).remaining,25);
 await assert.rejects(call('bonus','bulk',randomUUID(),user,10,month),/Check the plan/);
 await assert.rejects(call('reset','scan',randomUUID(),user,0,month,99),/Usage changed/);
 assert.equal((await call('reset','scan',randomUUID(),user,0,month,100)).remaining,125);
 await assert.rejects(call('bonus','scan',randomUUID(),user,10,'1999-01-01'),/Check the plan/);
 await db.exec(`reset role;update pb_scan_balances set period='1999-01-01';`);
 assert.equal((await db.query('select count(*)::int n from pb_staff_history')).rows[0].n,2);
 await as(user);assert.equal((await call()).remaining,100);
 for(const tier of ['enthusiast','vendor','shop']){
   await db.exec("reset role;update profiles set subscription_tier='"+tier+"' where id='"+user+"'");await as(user);
   for(const k of ['scan','bulk'])assert.equal((await call('status',k)).base,tier==='shop'?null:1000);
 }
 await db.close();console.log('Access, idempotency, final unit, reset, promo, audit, month and tier checks passed');
})().catch(e=>{console.error(e.message,e.where);process.exit(1)});
