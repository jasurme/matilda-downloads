// Durable optimistic sync. Frozen requests survive lost replies and process restarts.
export const copy = value => JSON.parse(JSON.stringify(value));
export const key = row => row.kind + ':' + row.id;
export function fresh(owner) { return {version:1,owner,cursor:0,records:[],queue:[],chats:{},drafts:{},recovery:null}; }
export class Planner {
 constructor(state,save,rpc,uuid=()=>crypto.randomUUID()) {this.state={...fresh(state.owner),...state};this.persist=save;this.rpc=rpc;this.uuid=uuid;this.running=false;}
 rows(kind) { return this.state.records.filter(r=>r.kind===kind&&!r.deleted); }
 row(kind,id) { return this.state.records.find(r=>r.kind===kind&&r.id===id); }
 freeze(row) {return {operation_id:this.uuid(),id:row.id,kind:row.kind,base_revision:row.revision,body:copy(row.body),deleted:row.deleted,generation:row.generation};}
 async save(kind,id,body,deleted=false) {
  let row=this.row(kind,id);if(!row){row={kind,id,body:{},revision:0,generation:0,deleted:false,state:'pending'};this.state.records.push(row);}
  if(row.state==='conflict')throw new Error('Review the conflicting versions in Settings before editing again.');
  if(row.state==='needs attention')this.state.queue=this.state.queue.filter(op=>key(op)!==key(row));
  row.body=copy(body);row.deleted=deleted;row.generation++;row.state='pending';
  if(!this.state.queue.some(op=>key(op)===key(row)))this.state.queue.push(this.freeze(row));
  await this.persist(this.state);return row;
 }
 async resolve(kind,id,local) {
  const row=this.row(kind,id);if(!row?.remote)throw new Error('No conflict to resolve.');const remote=row.remote;
  this.state.queue=this.state.queue.filter(op=>key(op)!==key(row));
  if(local){row.revision=remote.revision;row.generation++;row.state='pending';delete row.remote;this.state.queue.push(this.freeze(row));}
  else Object.assign(row,remote,{state:'synced',generation:row.generation+1,remote:null});
  await this.persist(this.state);
 }
 accept(remote) {
  let row=this.row(remote.kind,remote.id);
  if(!row){this.state.records.push({...copy(remote),state:'synced',generation:0});return;}
  if(row.revision>=remote.revision)return;
  if(row.state==='pending'||row.state==='conflict'||row.state==='needs attention'){row.remote=copy(remote);return;}
  Object.assign(row,copy(remote),{state:'synced',remote:null});
 }
 async sync() {
  if(this.running)return;this.running=true;
  try {
   const provenance=await this.rpc('planner_recovery_identity',{});const identity=JSON.stringify(provenance||[]);
   if(this.state.recovery!==null && this.state.recovery!==identity)throw new Error('Cloud recovery changed. Export your offline backup before reconnecting this cache.');
   this.state.recovery=identity;
   while(true){const op=this.state.queue.find(op=>this.row(op.kind,op.id)?.state==='pending');if(!op)break;
    let result;try {result=await this.rpc('planner_apply',{operation:op});}catch(error){if([400,403,409,422].includes(error.code)){const row=this.row(op.kind,op.id);row.state='needs attention';row.error=error.message;await this.persist(this.state);continue;}throw error;}
    const row=this.row(op.kind,op.id);if(!row)throw new Error('The queued original is missing.');
    this.state.queue=this.state.queue.filter(item=>item.operation_id!==op.operation_id);
    if(result.status==='applied'){
     if(row.generation===op.generation)Object.assign(row,copy(result),{state:'synced',remote:null});
     else{row.revision=result.revision;row.state='pending';row.remote=null;this.state.queue.push(this.freeze(row));}
    }else{row.state='conflict';row.remote=copy(result);}
    await this.persist(this.state);
   }
   while(true){const page=await this.rpc('planner_pull',{after_cursor:this.state.cursor,page_size:250});if(page.cursor<this.state.cursor||(page.more&&page.cursor===this.state.cursor))throw new Error('Invalid sync cursor.');for(const row of page.changes)this.accept(row);this.state.cursor=page.cursor;await this.persist(this.state);if(!page.more)break;}
  }finally{this.running=false;}
 }
}
export function conversations(planner) {
 const all=copy(planner.state.chats);
 const jobs=planner.rows('ask').filter(j=>['Matilda chat v1','Matilda chat v2'].includes(j.body.source)).sort((a,b)=>(a.body.created_at||'').localeCompare(b.body.created_at||''));
 for(const job of jobs){let context;try{context=JSON.parse(job.body.context);}catch{continue;}const id=context.thread_id;if(!id)continue;
  const thread=all[id]||{id,title:context.title||job.body.prompt?.slice(0,60)||'Chat',messages:[],date:job.body.created_at};if(thread.deleted)continue;
  if(!thread.messages.some(m=>m.job===job.id&&m.role==='user'))thread.messages.push({id:job.id,role:'user',text:job.body.prompt,job:job.id,date:job.body.created_at});
  if(job.body.state==='completed'&&!thread.messages.some(m=>m.job===job.id&&m.role==='assistant')){let text=job.body.answer;try{text=JSON.parse(text).text||text;}catch{}const at=thread.messages.findIndex(m=>m.job===job.id&&m.role==='user');thread.messages.splice(at+1,0,{id:job.id+'-answer',role:'assistant',text,job:job.id,date:job.body.completed_at});}
  thread.date=job.body.created_at;all[id]=thread;
 }
 return Object.values(all).filter(t=>!t.deleted).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
}
