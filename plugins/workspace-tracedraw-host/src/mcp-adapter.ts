import crypto from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { FolioError } from '@folio/base-contract'

export interface McpManagerLike {
  register(name: string, entry: {transport:'stdio';command:string;args:string[];startupTimeoutMs:number;toolCallTimeoutMs:number}): ()=>void
  list(): Array<{name:string;status:{state:string;lastError?:string;reason?:string}}>
  restart(name:string): Promise<void>
}
export interface ToolDispatcher {
  execute(input:{calls:Array<{type:'tool-call';id:string;name:string;arguments:string}>;signal:AbortSignal}): Promise<{results:Array<{result:{isError:boolean;value?:unknown;error?:{message?:string};content?:Array<{type:string;text?:string}>}}> }>
}
export function createTraceDrawAdapter(manager: McpManagerLike | undefined, tools: ToolDispatcher | undefined) {
  const server = 'folio-tracedraw'
  let unregister: (()=>void) | undefined
  let executable = ''
  const lifetime = new AbortController()
  function state() { return manager?.list().find(s=>s.name===server)?.status ?? {state:'disconnected',lastError:'尚未连接 TraceDraw'} }
  async function connect(path: string, signal?: AbortSignal): Promise<ReturnType<typeof state>> {
    if (!manager || !tools) throw new FolioError('mcp_unavailable','DSH MCP 管理器或工具执行器未加载',503)
    if (!path.trim()) throw new FolioError('tracedraw_path','请先选择 TraceDraw 程序',400)
    const joined = AbortSignal.any([lifetime.signal, signal ?? new AbortController().signal, AbortSignal.timeout(15000)])
    if (unregister && path===executable) await manager.restart(server)
    else {
      unregister?.()
      unregister = manager.register(server,{transport:'stdio',command:path,args:['--mcp'],startupTimeoutMs:12000,toolCallTimeoutMs:30000})
      executable = path
    }
    while (true) {
      joined.throwIfAborted()
      const status = state()
      if (status.state==='connected') return status
      if (['failed','waiting-credentials','waiting-authorization'].includes(status.state)) {
        throw new FolioError('tracedraw_connection',`${status.lastError || status.reason || '连接失败'}。请确认选择的是 tracedraw.exe，且程序版本支持 MCP。`,503)
      }
      await delay(200,undefined,{signal:joined})
    }
  }
  async function callTool(name: 'new_document'|'open'|'save'|'run_script', args: Record<string,unknown>, signal?:AbortSignal):Promise<string> {
    if (state().state!=='connected' || !tools) throw new FolioError('tracedraw_disconnected','请先连接 TraceDraw',503)
    const result = await tools.execute({calls:[{type:'tool-call',id:crypto.randomUUID(),name:`mcp__${server}__${name}`,arguments:JSON.stringify(args)}],
      signal:AbortSignal.any([lifetime.signal,signal??new AbortController().signal,AbortSignal.timeout(35000)])})
    const outcome = result.results[0]?.result
    if (!outcome || outcome.isError) throw new FolioError('tracedraw_script',outcome?.error?.message || 'TraceDraw 脚本执行失败',502)
    const value = outcome.value
    if(value&&typeof value==='object'&&'isError' in value&&value.isError) {
      const detail='content' in value&&Array.isArray(value.content)?value.content.filter(b=>b?.type==='text').map(b=>b.text).join('\n'):''
      throw new FolioError('tracedraw_script',detail||'TraceDraw 拒绝执行操作',502)
    }
    if (!value || typeof value!=='object' || !('content' in value) || !Array.isArray(value.content)) throw new FolioError('tracedraw_result','TraceDraw 返回格式错误',502)
    return value.content.filter((b):b is {type:'text';text:string}=>Boolean(b)&&typeof b==='object'&&b.type==='text'&&typeof b.text==='string').map(b=>b.text).join('\n')
  }
  return {state,connect,callTool,runScript:(source:string,signal?:AbortSignal)=>callTool('run_script',{source},signal),dispose(){lifetime.abort();unregister?.();unregister=undefined}}
}
