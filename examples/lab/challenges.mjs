export const challenges = [
 {table:'dispatch', title:'First driver wins', story:'Two drivers see the same airport pickup. Only one can claim it. The rider can check the assignment.', actors:['Rider','Driver A','Observer','Driver B'], action:'Claim pickup', kind:'race', key:'Airport pickup'},
];

export function challengeRecipe(item) {
 const {table}=item;
 const schema={name:table,columns:[
 {name:'slot',type:'text',unique:true,nullable:false},
 {name:'actor_id',type:'uuid',nullable:false,references:{table:'system_users'}},
 ]};
 const read={table,action:'read',columns:'*'};
 const create={table,action:'create',columns:['slot','actor_id'],checkFilter:{actor_id:{_equals:'$USER_ID'},slot:{_equals:item.key}}};
 return {schema,customers:[read],staff:[read,create]};
}
