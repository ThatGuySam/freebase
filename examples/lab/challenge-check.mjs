import assert from 'node:assert/strict';
export async function check(item,pages) {
 const {owner,worker,substitute}=pages;
 const participants=[worker,substitute];
 const pattern='**/'+item.table;
 let release;
 const ready=new Promise(resolve=>{release=resolve});
 let waiting=0;
 const codes=await Promise.all(participants.map(async page=>{
 await page.route(pattern,async route=>{
 if(route.request().method()==='POST'){
 if(++waiting===2)release();
 await ready;
 }
 await route.continue();
 });
 const response=page.waitForResponse(r=>r.url().endsWith('/'+item.table)&&r.request().method()==='POST');
 await page.getByRole('button',{name:item.action}).click();
 const code=(await response).status();
 await page.unroute(pattern);
 return code;
 }));
 assert.deepEqual([...codes].sort(),[201,409]);
 await owner.getByText('Refresh',{exact:true}).click();
 const row=owner.locator('article');
 await row.waitFor();
 assert.equal(await row.innerText(),item.key+' · '+item.actors[codes[0]===201?1:3]);
}
