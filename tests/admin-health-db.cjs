const {PGlite}=require('@electric-sql/pglite');
const assert=require('node:assert/strict');
const sql=require('node:fs').readFileSync(require.resolve('../SQL Migrations/migration_admin_job_health.sql'),'utf8');
(async()=>{
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create function auth.uid() returns int language sql as $$select current_setting('app.uid')::int$$;
 create table profiles(id int,is_admin boolean,is_banned boolean,is_deleted boolean);
 insert into profiles values(1,true,false,false),(2,false,false,false),(3,true,true,false),(4,true,false,true);`);
 await db.exec(sql);
 const checks=await db.exec(sql);
 assert.ok(Object.values(checks.at(-1).rows[0]).every(Boolean));
 const read=()=>db.query('select * from pb_admin_job_health()');
 const write=(o,j='resolve-calls')=>db.query('select pb_record_job($1,$2)',[j,o]);
 await db.exec('set role anon');await assert.rejects(read(),/permission denied/);
 await db.exec('set role service_role');
 await assert.rejects(write('invalid'),/check constraint/);
 await assert.rejects(write('ok','other'),/check constraint/);
 await write('partial');await write('ok');
 for(const id of [2,3,4,5]){
   await db.exec("set role authenticated;set app.uid='"+id+"'");
   await assert.rejects(read(),/Access denied/);
 }
 await db.exec("set app.uid='1'");
 await assert.rejects(write('failed'),/permission denied/);
 await assert.rejects(db.query('select * from pb_job_health'),/permission denied/);
 const {rows}=await read();
 assert.equal(rows.length,1);assert.equal(rows[0].outcome,'ok');assert.ok(rows[0].last_issue);
 await db.close(); console.log('Job health migration passed');
})().catch(e=>{console.error(e);process.exitCode=1});
