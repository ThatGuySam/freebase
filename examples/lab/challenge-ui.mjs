export async function show({item,role,users,request}) {
 const section=document.querySelector('section');
 const button=document.createElement('button');
 button.textContent=item.action;
 const results=document.createElement('div');
 const refresh=document.createElement('button');
 refresh.textContent='Refresh';
 section.append(button,refresh,results);
 const actor=users[role].id;
 const label=id=>item.actors[Object.values(users).findIndex(u=>u.id===id)];
 async function list(){
 const rows=await request('GET');
 results.replaceChildren();
 for(const row of rows){
 const record=document.createElement('article');
 record.textContent=row.slot+' · '+label(row.actor_id);
 results.append(record);
 }
 if(!rows.length) results.textContent='No visible records';
 }
 refresh.onclick=list;
 button.hidden=!['worker','substitute'].includes(role);
 button.onclick=async()=>{
 const output=document.querySelector('output');
 try {await request('POST','',{slot:item.key,actor_id:actor});}
 catch(error){if(!output.textContent.endsWith('409')){output.textContent+=' · '+error.message;return;}}
 const result=output.textContent;
 await list();
 output.textContent=result+' · '+output.textContent;
 };
 await list();
}
