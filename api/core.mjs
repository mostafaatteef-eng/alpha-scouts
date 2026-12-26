import pg from 'pg';
import {createHash,randomBytes} from 'node:crypto';
const {Pool}=pg;
let pool;
const sha=x=>createHash('sha256').update(x).digest('hex');
const cookie=req=>/(?:^|;\s*)__Host-asos=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
const specs={
 units:{cols:['stage_id','name','capacity'],required:['stage_id','name']},
 members:{cols:['membership_no','full_name','birth_date','unit_id','status'],required:['membership_no','full_name','birth_date','unit_id','status']},
 activities:{cols:['title','kind','starts_at','ends_at','capacity','status'],required:['title','kind','starts_at','ends_at','capacity']},
 attendance_sessions:{cols:['unit_id','activity_id','starts_at'],required:['unit_id','starts_at']},
 attendance:{cols:['session_id','member_id','status'],required:['session_id','member_id','status']},
 tasks:{cols:['title','due_at','status','progress'],required:['title','status','progress']}
};
const readOnly=new Set(['stages','access_grants']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function validate(entity,b){if(!b||typeof b!=='object'||Array.isArray(b))throw Error('Invalid input');const spec=specs[entity],result={};for(const k of spec.cols){let v=b[k];if(v==null||v===''){if(spec.required.includes(k))throw Error('Required: '+k);continue;}if(k.endsWith('_id')){if(typeof v!=='string'||!uuid.test(v))throw Error('Invalid identifier');}else if(['capacity','progress'].includes(k)){v=Number(v);if(!Number.isInteger(v)||v<(k==='progress'?0:1)||v>(k==='progress'?100:10000))throw Error('Invalid number');}else{if(typeof v!=='string'||!v.trim()||v.length>250)throw Error('Invalid text');v=v.trim();}result[k]=v;}if(entity==='members'&&result.full_name.split(/\s+/).length<4)throw Error('Four-part name required');if(entity==='tasks'&&result.status==='completed'&&result.progress!==100)throw Error('Completion requires 100%');return result;}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 const out=(status,body)=>res.status(status).json(body);
 const action=typeof req.query.action==='string'?req.query.action:'';
 if(action==='status'&&req.method==='GET')return out(200,{version:'0.2',configured:!!process.env.ASOS_DATABASE_URL,googleEnabled:false,environment:'synthetic preview'});
 if(process.env.VERCEL_ENV==='production')return out(503,{error:'Production release disabled'});
 if(!process.env.ASOS_DATABASE_URL)return out(503,{error:'Secure database connection not configured'});
 if(!['GET','POST','PUT'].includes(req.method))return out(405,{error:'Method not allowed'});
 if(req.method!=='GET'){if(req.headers.origin!=='https://'+req.headers.host)return out(403,{error:'Invalid origin'});if(!req.headers['content-type']?.startsWith('application/json'))return out(415,{error:'JSON required'});}
 try{pool??=new Pool({connectionString:process.env.ASOS_DATABASE_URL,max:2,connectionTimeoutMillis:8000,idleTimeoutMillis:10000,ssl:{rejectUnauthorized:true}});const db=await pool.connect();try{
 await db.query('BEGIN');
 const finish=async(status,body)=>{await db.query('COMMIT');return out(status,body);};
 const raw=req.body;
 if(req.method!=='GET'&&(!raw||typeof raw!=='object'||JSON.stringify(raw).length>16000)){await db.query('ROLLBACK');return out(400,{error:'Invalid request'});}
 if(action==='login'&&req.method==='POST'){
 const {login,password}=raw;
 if(typeof login!=='string'||typeof password!=='string'||! /^[A-Z0-9-]{4,64}$/i.test(login)||Buffer.byteLength(password)>72)return finish(400,{error:'Invalid credentials'});
 const token=randomBytes(32).toString('hex');const r=await db.query('SELECT asos_auth.login($1,$2,$3) AS id',[login,password,sha(token)]);
 if(!r.rows[0].id)return finish(401,{error:'Invalid credentials or too many attempts'});
 res.setHeader('Set-Cookie','__Host-asos='+token+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800');return finish(200,{ok:true});
 }
 const t=cookie(req);if(!t)return finish(401,{error:'Authentication required'});
 const r=await db.query('SELECT asos_auth.resolve_session($1) AS id',[sha(t)]);const actor=r.rows[0].id;if(!actor)return finish(401,{error:'Session expired'});
 if(action==='logout'&&req.method==='POST'){await db.query('SELECT asos_auth.logout($1)',[sha(t)]);res.setHeader('Set-Cookie','__Host-asos=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');return finish(200,{ok:true});}
 await db.query("SELECT set_config('asos.actor',$1,true)",[actor]);
 if(action==='me'&&req.method==='GET'){const g=await db.query('SELECT role_code,unit_id FROM access_grants WHERE account_id=$1',[actor]);return finish(200,{roles:g.rows});}
 if(action==='dashboard'&&req.method==='GET'){const result=await db.query("SELECT (SELECT count(*)::int FROM members WHERE status='active') AS members,(SELECT count(*)::int FROM units) AS units,(SELECT count(*)::int FROM activities) AS activities,(SELECT count(*)::int FROM tasks WHERE status NOT IN ('completed','cancelled')) AS tasks,(SELECT round(100.0*count(*) FILTER(WHERE status IN ('present','late','early_departure'))/nullif(count(*),0))::int FROM attendance) AS \"attendanceRate\"");return finish(200,result.rows[0]);}
 if(!Object.hasOwn(specs,action)&&!readOnly.has(action))return finish(404,{error:'Unknown resource'});
 if(req.method==='GET'){const result=await db.query('SELECT * FROM '+action+' LIMIT 1000');return finish(200,result.rows);}
 if(readOnly.has(action))return finish(403,{error:'Read only'});
 let row;try{row=validate(action,raw);}catch(e){return finish(400,{error:e.message});}
 const keys=Object.keys(row),values=Object.values(row);
 if(req.method==='POST'){const q='INSERT INTO '+action+' ('+keys.join(',')+') VALUES ('+keys.map((_,i)=>'$'+(i+1)).join(',')+') RETURNING *';return finish(201,(await db.query(q,values)).rows[0]);}
 if(action==='attendance'||!uuid.test(req.query.id||''))return finish(400,{error:'Invalid update'});
 const q='UPDATE '+action+' SET '+keys.map((k,i)=>k+'=$'+(i+1)).join(',')+' WHERE id=$'+(keys.length+1)+' RETURNING *';const updated=await db.query(q,[...values,req.query.id]);return finish(updated.rowCount?200:404,updated.rows[0]||{error:'Not found'});
 }catch(e){await db.query('ROLLBACK').catch(()=>{});return out(e.code==='42501'?403:e.code?.startsWith('23')||e.code?.startsWith('22')?400:500,{error:e.code==='42501'?'Permission denied':e.code?.startsWith('23')||e.code?.startsWith('22')?'Invalid or conflicting record':'Request failed'});}finally{db.release();}
 }catch{return out(503,{error:'Database unavailable'});}
}
