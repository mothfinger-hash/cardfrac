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
 create table collection_items(id uuid primary key default gen_random_uuid(),user_id uuid,api_card_id text,is_ghost boolean,sold_offline boolean,notes text);
 insert into collection_items(user_id,api_card_id,is_ghost,notes) select u.id,c.id,c.id='4','SECRET' from auth.users u,catalog c;
 create table follows(follower_id uuid,followed_id uuid);
 create table blocked_users(blocker_id uuid,blocked_id uuid);`)
 const sql=fs.readFileSync(require.resolve('../../SQL Migrations/migration_living_showcase.sql'),'utf8')
 await db.exec(sql);await db.exec(sql)
 const users=(await db.query('select id from auth.users')).rows.map(x=>x.id)
 const ids=await Promise.all(users.map(async u=>(await db.query('select id from collection_items where user_id=$1 order by api_card_id',[u])).rows.map(x=>x.id)))
 const admin=q=>db.exec('reset role;'+q)
 const asUser=i=>admin("set role "+(i==null?'anon':'authenticated')+";set test.uid='"+(users[i]||'')+"'")
 await admin(`alter table collection_items add game_type text,add language text,add variant text,add product_type text,
 add condition text,add quantity int default 1,add listed_online_qty int default 0,add on_shelf_qty int default 0;
 create table listings(seller_id uuid,api_card_id text,status text);
 insert into follows select a.id,b.id from auth.users a,auth.users b where a.id<>b.id;`)
 for(let i=0;i<3;i++)await db.query("update collection_items set is_ghost=true where id=$1",[ids[i][(i+2)%3]])
 const migration=fs.readFileSync(require.resolve('../../SQL Migrations/migration_trade_chains.sql'),'utf8')
 await db.exec(migration);await db.exec(migration)
 const call=async(action='read',room=null,offer=null,want=null)=>(await db.query(
  'select pb_trade_chains($1,$2,$3,$4) as result',[action,room,offer,want])).rows[0].result
 const join=async(i,room='pbmeet')=>{await asUser(i);return call('join',room,ids[i][i],ids[i][(i+2)%3])}
 await asUser(null);await assert.rejects(call(),/permission/)
 await asUser(0)
 await assert.rejects(db.query('select * from pb_chain_entries'),/permission/)
 await assert.rejects(db.query('select pb_chain_key(null,null,false)'),/permission/)
 await assert.rejects(call('join','pbmeet',ids[1][1],ids[0][2]),/different/)
 await assert.rejects(join(0,'bad'),/Invalid/)
 assert.equal((await join(0)).matches.length,0)
 assert.equal((await join(1)).matches.length,0)
 assert.equal((await join(2,'elsewhere')).matches.length,0)
 await join(2)
 for(let i=0;i<3;i++){
   await asUser(i)
   const {matches}=await call()
   assert.equal(matches.length,1)
   assert.deepEqual(matches[0].legs.map(l=>l.name),[0,1,2].map(j=>'Card'+((i+j)%3+1)))
   assert.doesNotMatch(JSON.stringify(matches),/SECRET|@|[0-9a-f]{8}-/)
 }
 await asUser(3);assert.deepEqual(await call(),{state:'off'})
 const checkHidden=async sql=>{await admin(sql);await asUser(0);assert.deepEqual((await call()).matches,[])}
 await checkHidden("insert into blocked_users values('"+users[1]+"','"+users[2]+"')")
 await checkHidden("truncate blocked_users;delete from follows where follower_id='"+users[2]+"' and followed_id='"+users[1]+"'")
 await admin("insert into follows values('"+users[2]+"','"+users[1]+"')")
 for(const change of ["language='JP'","variant='foil'","sold_offline=true","quantity=0","on_shelf_qty=1","listed_online_qty=1","condition='graded'","is_ghost=true"]){
   await checkHidden("update collection_items set "+change+" where id='"+ids[1][1]+"'")
   await admin("update collection_items set language=null,variant=null,sold_offline=false,quantity=1,on_shelf_qty=0,listed_online_qty=0,condition=null,is_ghost=false where id='"+ids[1][1]+"'")
 }
 await checkHidden("insert into listings values('"+users[1]+"','2','active')")
 await checkHidden("truncate listings;update pb_chain_entries set expires=now() where owner='"+users[2]+"'")
 await asUser(2);assert.equal((await call()).state,'expired')
 await join(2);assert.equal((await call('leave')).state,'off')
 await asUser(0);assert.equal((await call()).matches.length,0)
 await join(2)
 if(process.argv.includes('--ui')){
   await require('./ui.cjs')({db,call,users,ids,admin,asUser})
   await join(0)
 }
 await checkHidden("delete from collection_items where id='"+ids[1][1]+"'")
 await db.close();console.log('Three perspectives, consent, privacy, block, availability, exact prints, expiry and withdrawal passed')
})().catch(e=>{console.error(e.message,e.where,e.detail);process.exitCode=1})
