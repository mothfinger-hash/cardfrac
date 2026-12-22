const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const s=fs.readFileSync(require.resolve('../pb-app.js'),'utf8'),ctx={};
vm.runInNewContext(s.slice(s.indexOf('var _CARD_MEMORY_SOURCES'),s.indexOf('function _fmtMemoryDate'))+
 s.slice(s.indexOf('function pbArchiveRows'),s.indexOf('async function pbOpenArchive')),ctx);
const card={user_id:'me',id:1,created_at:'2026-01-10T02:04:00Z'};
const cards=[card,{...card,id:2,became_owned_at:'2026-11-01T00:01:00Z'},
 {...card,id:3,is_ghost:true},{...card,id:4,sold_offline:true},{...card,id:5,user_id:'other'},
 {...card,id:6,purchase_date:'2025-02-02'},{...card,id:7,created_at:null}];
const notes=[{user_id:'me',collection_item_id:1,acquired_date:'2026-12-15',source:'traded'},
 {user_id:'other',collection_item_id:2,note:'private'}];
const rows=ctx.pbArchiveRows(cards,notes,'me');
assert.deepEqual(Array.from(rows,r=>r.c.id),[1,2,6,7]);
assert.equal(rows[0].source,'Traded for it');
assert.equal(rows[1].day,'2026-11-01');assert.equal(rows[1].m,undefined);
assert.equal(rows[2].source,'Purchased');assert.equal(rows[3].day,'');
assert.equal(ctx.pbArchiveRows(cards,notes,null).length,0);
console.log('Archive dates, sources, ownership and private note separation passed.');
