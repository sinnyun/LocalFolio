import {describe,expect,it,vi} from 'vitest'
import {createTraceDrawAdapter, type ToolDispatcher} from '../mcp-adapter.js'
describe('DSH managed TraceDraw adapter',()=>{
  it('uses the tool pipeline, propagates failures and unregisters on disposal',async()=>{
    const dispose=vi.fn()
    const manager={register:vi.fn(()=>dispose),restart:vi.fn(async()=>{}),list:()=>[{name:'folio-tracedraw',status:{state:'connected'}}]}
    const execute=vi.fn(async(_input:Parameters<ToolDispatcher['execute']>[0])=>({results:[{result:{isError:false,value:{content:[{type:'text',text:'ok'}]}}}]}))
    const adapter=createTraceDrawAdapter(manager,{execute})
    await adapter.connect('C:/中文/tracedraw.exe')
    expect(manager.register).toHaveBeenCalledWith('folio-tracedraw',expect.objectContaining({args:['--mcp']}))
    expect(await adapter.runScript('print(1)')).toBe('ok')
    expect(execute.mock.calls[0]?.[0]).toMatchObject({calls:[{name:'mcp__folio-tracedraw__run_script',arguments:'{"source":"print(1)"}'}]})
    adapter.dispose();expect(dispose).toHaveBeenCalledOnce()
  })
  it('does not report a rejected tool operation as inserted',async()=>{
    const manager={register:()=>()=>{},restart:async()=>{},list:()=>[{name:'folio-tracedraw',status:{state:'connected'}}]}
    const adapter=createTraceDrawAdapter(manager,{execute:async()=>({results:[{result:{isError:true,error:{message:'没有图稿'}}}]})})
    await expect(adapter.runScript('print(1)')).rejects.toThrow('没有图稿')
    adapter.dispose()
  })
  it('rejects an MCP error wrapped inside a successful dispatcher response',async()=>{
    const manager={register:()=>()=>{},restart:async()=>{},list:()=>[{name:'folio-tracedraw',status:{state:'connected'}}]}
    const adapter=createTraceDrawAdapter(manager,{execute:async()=>({results:[{result:{isError:false,value:{isError:true,content:[{type:'text',text:'script failed'}]}}}]})})
    await expect(adapter.runScript('bad()')).rejects.toThrow('script failed')
    adapter.dispose()
  })
})
