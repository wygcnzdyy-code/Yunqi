import {endpoint} from './workspace.js';

export class SwitchError extends Error {}
export function requireSwitch(ok, message) {
    if (!ok) throw new SwitchError(message);
}
function failure(error) {
    return error instanceof SwitchError ? error : new SwitchError('连接读取或写入失败，请检查宿主权限。');
}
const same=(a,b)=>a.protocol===b.protocol && a.url===b.url && a.type===b.type && a.nativeId===b.nativeId;
const matches=(a,b)=>same(a,b) && a.model===b.model;

function route(data,connectionId) {
    const c=data.connections.find(x=>x.id===connectionId);
    const m=data.models.find(x=>x.id===c?.modelId);
    const k=data.keys.find(x=>x.id===c?.keyId);
    const p=data.providers.find(x=>x.id===c?.providerId);
    requireSwitch(c && p && k && m && k.providerId===p.id && m.providerId===p.id &&
        m.keyId===k.id && p.protocol===c.protocol,'连接引用不完整，请重新选择。');
    return {url:endpoint(p.url),protocol:p.protocol,type:k.type,nativeId:k.nativeId,model:m.remoteId};
}

function known(data,state) {
    if(state.nativeBase)return null;
    const keys=new Set(data.keys.filter(k=>k.type===state.type && k.nativeId===state.nativeId).map(k=>k.id));
    const providers=new Set(data.providers.filter(p=>p.protocol===state.protocol && endpoint(p.url)===state.url).map(p=>p.id));
    const models=new Set(data.models.filter(m=>m.remoteId===state.model).map(m=>m.id));
    const ids=data.connections.filter(c=>keys.has(c.keyId)&&providers.has(c.providerId)&&models.has(c.modelId));
    return ids.length===1 ? ids[0].id : null;
}

function expand(data,items) {
    requireSwitch(Array.isArray(items) && items.length,'未选择任何连接。');
    const selected=new Map();
    for (const {targetId,connectionId} of items) {
        requireSwitch(!selected.has(targetId),'同一入口不能重复应用。');
        requireSwitch(targetId==='main'||data.bindings.some(x=>x.id===targetId),'副入口不存在。');
        selected.set(targetId,connectionId);
    }
    for (const b of data.bindings) {
        if (b.mode!=='follow') continue;
        if (selected.get('main')) {
            requireSwitch(!selected.has(b.id)||selected.get(b.id)===selected.get('main'),'跟随主连接的条目与方案冲突。');
            selected.set(b.id,selected.get('main'));
        } else requireSwitch(!selected.get(b.id),'请先关闭跟随主连接，或与主连接一起切换。');
    }
    const active=Array.from(selected).filter(([,v])=>v!==null);
    requireSwitch(active.length,'方案没有需要修改的项目。');
    return active;
}

// All actions are bounded. A timed-out write may still be in progress in the
// host, so its original snapshot is retained instead of claiming rollback.
async function bounded(action,parent,ms) {
    const abort=new AbortController();
    let reject, timer;
    const stop=()=>{abort.abort(); reject(new SwitchError('操作取消或等待超时。'));};
    const timeout=new Promise((_,fail)=>{ reject=fail; timer=setTimeout(stop,ms); });
    parent?.addEventListener('abort',stop,{once:true});
    try {
        requireSwitch(!parent?.aborted,'操作已取消。');
        return await Promise.race([action(abort.signal),timeout]);
    } finally {
        clearTimeout(timer);
        parent?.removeEventListener('abort',stop);
    }
}

export class Registry {
    #list=new Map();
    register(id,adapter) {
        requireSwitch(!this.#list.has(id) && typeof adapter==='function','适配器重复或无效。');
        this.#list.set(id,adapter);
    }
    async resolve(binding,signal) {
        const key=binding ? binding.plugin?.adapterId : 'main';
        requireSwitch(!binding || (key && key!=='main' && key!=='unverified'),'该插件入口尚未适配。');
        const make=this.#list.get(key);
        requireSwitch(make,'未找到经过验证的适配器。');
        return make(binding,signal);
    }
}

const retain=({adapter,...step})=>({...step,resource:adapter.resource});
const summary=step=>({targetId:step.targetId,connectionId:step.connectionId,
    previousConnectionId:step.previousConnectionId,before:step.before.model||'酒馆原生',after:step.after.model||'酒馆原生'});

export function coordinator({getData,resolve,onStage,onCommit,onRollback,exclusive,timeoutMs=20000}) {
    let busy=false, last=null, recovery=null, reason='';
    async function open(data,targetId,signal,desired) {
        const b=targetId==='main'?null:data.bindings.find(x=>x.id===targetId);
        requireSwitch(targetId==='main'||b,'副入口已移除。');
        return resolve(b,signal,desired);
    }
    async function inspect(targetId='main') {
        try {
            return await bounded(async signal=>{
                const data=getData();
                const adapter=await open(data,targetId,signal);
                const state=await adapter.read(signal);
                return {...state,supported:!adapter.reason,reason:adapter.reason??'',connectionId:known(data,state)};
            },null,timeoutMs);
        } catch (e) { return {supported:false,reason:failure(e).message,connectionId:null}; }
    }
    async function prepare(data,items,signal,restore) {
        const result=[];
        const seen=new Set();
        const pairs=restore ? restore.map(x=>[x.targetId,x.previousConnectionId]) : expand(data,items);
        for (const [targetId,connectionId] of pairs) {
            const old=restore?.find(x=>x.targetId===targetId);
            const after=old?.before ?? route(data,connectionId);
            if(!after.nativeId&&!after.nativeBase)throw new SwitchError('临时密钥仅供直连。请在渠道中绑定酒馆自定义密钥，或使用云启存储保存密钥后切换。');
            const adapter=await open(data,targetId,signal,after);
            requireSwitch(!adapter.reason,adapter.reason);
            requireSwitch(!seen.has(adapter.resource),'多个条目指向同一实际入口。');
            seen.add(adapter.resource);
            const before=await adapter.read(signal);
            if (old) requireSwitch(matches(before,old.after) && adapter.resource===old.resource,'连接已被外部修改，不能覆盖。');
            if (connectionId) {
                const c=data.connections.find(x=>x.id===connectionId);
                const p=data.providers.find(x=>x.id===c?.providerId);
                const m=data.models.find(x=>x.id===c?.modelId);
                const k=data.keys.find(x=>x.id===c?.keyId);
                requireSwitch(p?.enabled && !p.archived && m && !m.archived && !m.missing && k?.nativeId && !k.archived &&
                    matches(after,route(data,connectionId)),'目标已停用、下架或配置已变化。');
                requireSwitch((adapter.sessionRoute&&!m.capabilities?.length)||m.capabilities?.includes(adapter.capability),'模型能力与连接入口不匹配，请先核对能力。');
            }
            requireSwitch(adapter.capability!=='embedding','向量空间可能不兼容，请先独立评估索引迁移。');
            requireSwitch(adapter.sessionRoute||same(before,after),'当前适配器仅允许同协议、同地址、同活动密钥切换模型。');
            await adapter.preflight(before,after,signal);
            result.push({adapter,targetId,connectionId,before,after,previousConnectionId:known(data,before)});
        }
        return result;
    }
    async function preview(items,{detailed=false}={}) {
        try {return (await bounded(s=>prepare(getData(),items,s),null,timeoutMs)).map(detailed?step=>({...summary(step),resource:step.adapter.resource,url:step.after.url,nativeId:step.after.nativeId}):summary);}
        catch(e) {throw failure(e);}
    }

    async function compensate(changed) {
        const conflicts=[];
        for (const s of [...changed].reverse()) {
          try {
            const live=await bounded(signal=>s.adapter.read(signal),null,timeoutMs);
            if (matches(live,s.after)) {
                await bounded(signal=>s.adapter.write(s.after,s.before,signal,true),null,timeoutMs);
            } else requireSwitch(matches(live,s.before),'其他程序已修改配置。');
            await bounded(signal=>s.adapter.verify(s.before,signal),null,timeoutMs);
          } catch {
              conflicts.push(s.targetId);
          }
        }
        requireSwitch(!conflicts.length,'并非所有入口均可安全恢复。');
    }
    async function apply(items,{signal}={},restore=null) {
        requireSwitch(!busy,'已有切换正在进行。');
        requireSwitch(!recovery,'上次切换未确认，请核对宿主状态后重新加载。');
        busy=true;
        try {
            return await exclusive(async()=>{
                const changed=[];
                let uncertain=false, committing=false, staged=false;
                try {
                    const data=getData();
                    let signature=JSON.stringify(data);
                    const steps=await bounded(s=>prepare(data,items,s,restore),signal,timeoutMs);
                    requireSwitch(signature===JSON.stringify(getData()),'管理器配置已更改，请重新预览。');
                    if(onStage) {
                        await bounded(s=>onStage(steps.map(summary),s),signal,timeoutMs);
                        staged=true;
                        const saved=getData();
                        signature=JSON.stringify(saved);
                        const {pendingSwitch,...unchanged}=saved;
                        requireSwitch(JSON.stringify(unchanged)===JSON.stringify(data),'事务准备时配置变化。');
                    }
                    for (const step of steps) {
                        requireSwitch(signature===JSON.stringify(getData()),'管理器配置已更改，请重新预览。');
                        requireSwitch(!signal?.aborted,'操作已取消。');
                        if (!matches(step.before,step.after)) {
                            let marked=false;
                            uncertain=true;
                            await bounded(async s=>{
                                try {
                                    await step.adapter.write(step.before,step.after,s,false,()=>{
                                        requireSwitch(!s.aborted && !marked,'写入已取消。');
                                        changed.push(step);
                                        marked=true;
                                    });
                                    requireSwitch(marked,'适配器没有确认变更。');
                                }
                                finally { if (!s.aborted) uncertain=false; }
                            },signal,timeoutMs);
                        }
                        await bounded(s=>step.adapter.verify(step.after,s),signal,timeoutMs);
                    }
                    requireSwitch(signature===JSON.stringify(getData()),'管理器配置已更改，请重新核对。');
                    const updates=steps.map(summary);
                    if (onCommit) {
                        committing=true;
                        uncertain=true;
                        await bounded(async s=>{
                            try { await onCommit(updates,s); }
                            finally { if (!s.aborted) uncertain=false; }
                        },signal,timeoutMs);
                    }
                    if (changed.length) last=steps.map(retain);
                    return updates;
                } catch (e) {
                    if (!changed.length && !committing) {
                        if(staged&&onRollback)await onRollback();
                        throw e;
                    }
                    try {
                        requireSwitch(!uncertain,'未确认的写入。');
                        await compensate(changed);
                        requireSwitch(!committing,'管理器写入结果未知。');
                        if(staged&&onRollback)await onRollback();
                    } catch {
                        recovery=changed.map(retain);
                        reason=committing?'管理器提交未确认，原始快照已保留。请核对实际连接及历史。':'恢复未确认，原始快照已保留，请立即核对酒馆配置。';
                        throw new SwitchError(reason);
                    }
                    throw new SwitchError(failure(e).message+' 已回读并确认恢复原连接。');
                }
            });
        } catch(e) {throw failure(e);}
        finally {busy=false;}
    }
    return {
        inspect,preview,apply:(items,opts)=>apply(items,opts),
        async undo(opts) {requireSwitch(last,'暂无可恢复的切换记录。');return apply(null,opts,last);},
        snapshots:()=>({reason,last:last?.map(summary)??[],recovery:recovery?.map(summary)??[]}),
    };
}
