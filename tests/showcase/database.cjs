// Isolated PostgreSQL, no production data. Requires @electric-sql/pglite.
const {PGlite}=require('@electric-sql/pglite')
const fs=require('node:fs'), assert=require('node:assert/strict')
;(async()=>{
 const db=new PGlite()
 await db.exec(`
 create role anon; create role authenticated; create schema auth;
 create table auth.users(id uuid primary key default gen_random_uuid());
 insert into auth.users select gen_random_uuid() from generate_series(1,4);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table profiles as select id,false as is_deleted from auth.users;
 create table public_profiles_display(id uuid,username text);
 insert into public_profiles_display select id,'Player'||row_number() over() from auth.users;
 create table catalog(id text,name text,set_name text,card_number text,image_url text);
 insert into catalog select i::text,'Card'||i,'Demo',i::text,null from generate_series(1,4)i;
 create table collection_items(id uuid default gen_random_uuid(),user_id uuid,api_card_id text,is_ghost boolean,sold_offline boolean,notes text);
 insert into collection_items(user_id,api_card_id,is_ghost,notes) select u.id,c.id,c.id='4','SECRET' from auth.users u,catalog c;
 create table follows(follower_id uuid,followed_id uuid);
 create table blocked_users(blocker_id uuid,blocked_id uuid);`)
 const sql=fs.readFileSync(require.resolve('../../SQL Migrations/migration_living_showcase.sql'),'utf8')
 await db.exec(sql);await db.exec(sql)
 const users=(await db.query('select id from auth.users')).rows.map(x=>x.id)
 const ids=await Promise.all(users.map(async u=>(await db.query('select id from collection_items where user_id=$1 order by api_card_id',[u])).rows.map(x=>x.id)))
 const admin=q=>db.exec('reset role;'+q)
 const as=i=>admin("set role "+(i==null?'anon':'authenticated')+";set test.uid='"+(users[i]||'')+"'")
 const rpc=async(action='read',payload={})=>(await db.query('select pb_studio($1,$2) x',[action,JSON.stringify(payload)])).rows[0].x
 const view=async()=>(await db.query('select pb_view_case($1) x',[users[0]])).rows[0].x
 await as(null);await assert.rejects(rpc(),/permission/)
 await as(0)
 for(const t of ['pb_capsules','pb_cases','pb_battles','pb_ballots'])await assert.rejects(db.query('select * from '+t),/permission/)
 await assert.rejects(rpc('save',{cards:ids[1]}),/distinct/)
 await assert.rejects(rpc('save',{cards:ids[0].concat(ids[0][0])}),/distinct/)
 await rpc('save',{cards:ids[0],audience:'public'})
 await as(null);assert.equal((await view()).cards.length,4)
 await as(0);await rpc('hide');await as(1);assert.equal(await view(),null)
 await as(0);await rpc('save',{cards:ids[0],audience:'friends'})
 const sealed=await rpc('seal',{note:'PRIVATE'})
 assert.equal(sealed.capsules[0].note,null);assert.equal(sealed.capsules[0].cards,null)
 await assert.rejects(rpc('seal'),/still sealed/)
 await rpc('save',{cards:ids[0].slice(0,3),audience:'friends'})
 await admin("insert into follows values('"+users[1]+"','"+users[0]+"')")
 await as(1);assert.equal(await view(),null)
 await admin(`insert into follows select a.id,b.id from auth.users a,auth.users b where a.id<>b.id and a.id<>'${users[3]}' and b.id<>'${users[3]}' except select * from follows;`)
 await as(1);assert.equal((await view()).cards.length,3)
 assert.equal((await rpc('save',{cards:ids[1]})).capsules,null)
 const challenge={cards:['1','2','3'],prompt:'After dark',friend:users[0]}
 await assert.rejects(rpc('invite',{...challenge,cards:['1','2','4']}),/owned/)
 const battle=(await rpc('invite',challenge)).battles[0].id
 await as(0);assert.equal((await rpc()).battles[0].a,null)
 await rpc('accept',{battle,cards:challenge.cards})
 const vote={battle,choice:'A'}
 await assert.rejects(rpc('vote',vote),/unavailable/)
 await as(3);assert.equal((await rpc()).battles,null);await assert.rejects(rpc('vote',vote),/unavailable/)
 await as(2);const ballot=(await rpc('vote',vote)).battles[0]
 assert.equal(ballot.a.length,3);assert.equal(ballot.results,null);assert.doesNotMatch(JSON.stringify(ballot),/SECRET|Player|PRIVATE/)
 await assert.rejects(rpc('vote',vote),/duplicate/)
 await admin("update pb_battles set deadline=now()-interval '1 minute';update pb_capsules set opens=now()-interval '1 minute'")
 await as(0);const end=await rpc()
 assert.equal(end.capsules[0].cards.length,4);assert.equal(end.capsules[0].note,'PRIVATE')
 assert.equal(end.battles[0].results.countA,1);assert.match(end.battles[0].results.A,/Player/)
 await admin("insert into blocked_users values('"+users[0]+"','"+users[1]+"')")
 await as(1);assert.equal(await view(),null);assert.equal((await rpc()).battles,null)
 await as(0);await rpc('save',{cards:ids[0],audience:'public'})
 await as(1);assert.equal(await view(),null)
 await admin("update profiles set is_deleted=true where id='"+users[0]+"'")
 await as(null);assert.equal(await view(),null)
 await as(0);await assert.rejects(rpc(),/Sign in/)
 await admin('update profiles set is_deleted=false')
 if(process.argv.includes('--ui')){
   await admin('truncate pb_ballots,pb_battles,pb_capsules,pb_cases,blocked_users')
   await require('./ui.cjs')({users,ids,rpc,view,as,admin})
 }
 await db.close();console.log('Showcase, snapshots, ownership, blocks, blind voting and reveal passed')
})().catch(e=>{console.error(e.message,e.where);process.exitCode=1})
