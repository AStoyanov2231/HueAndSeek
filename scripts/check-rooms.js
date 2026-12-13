import { WebSocket } from 'ws'
import assert from 'node:assert/strict'
import { Actor } from '../src/actor.js'
import { maxPlayers } from '../src/rules.js'

const url='ws://127.0.0.1:'+(process.env.PORT||3000)+'/play'
const clients=[]
async function open() {
  const ws=new WebSocket(url)
  clients.push(ws)
  await new Promise((resolve,reject)=>{ ws.once('open',resolve); ws.once('error',reject) })
  const inbox=[]
  let notify
  ws.on('message',raw=>{
    const packet=JSON.parse(raw)
    if(packet.type==='frame') return
    inbox.push(packet)
    notify?.()
  })
  ws.command=(type,args)=>ws.send(JSON.stringify({type,...args}))
  ws.waitFor=(type,ok=()=>true)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Timed out waiting for '+type)),4500)
    notify=()=>{
      const i=inbox.findIndex(m=>m.type===type && ok(m))
      if(i<0) return
      clearTimeout(timer)
      notify=null
      resolve(inbox.splice(i,1)[0])
    }
    notify()
  })
  return ws
}
try {
  const host=await open()
  host.command('create',{name:'Host',tint:1})
  const {code}=await host.waitFor('joined')
  assert.match(code,/^[A-Z2-9]{6}$/)
  const guests=await Promise.all(Array.from({length:maxPlayers-1},async (_,i)=>{
    const g=await open()
    g.command('join',{code,name:'Guest '+(i+1),tint:i%7})
    g.ticket=await g.waitFor('joined')
    return g
  }))
  const full=await host.waitFor('state',s=>s.players.length===maxPlayers)
  assert.equal(new Set(full.players.map(p=>p.id)).size,maxPlayers)
  const extra=await open()
  extra.command('join',{code,name:'Guest 12'})
  assert.match((await extra.waitFor('error')).message,/full/)
  extra.command('create',{name:'Other room'})
  const other=await extra.waitFor('joined')
  assert.notEqual(other.code,code)
  host.command('chat',{text:'Ready?'})
  assert.equal((await guests[0].waitFor('chat')).text,'Ready?')
  extra.command('chat',{text:'Over here'})
  assert.equal((await extra.waitFor('chat')).text,'Over here')
  host.command('set',{key:'mode',value:'echo'})
  host.command('start')
  const active=[host,...guests]
  const model=new Actor()
  const skins=new Set()
  for(const [i,ws] of active.entries()) {
    const s=await ws.waitFor('state',m=>m.phase==='paint')
    assert.equal(s.players.filter(p=>p.pos).length,1)
    model.fill('#'+(0x637b50+0x000809*i).toString(16))
    const data=model.encode()
    skins.add(data)
    ws.command('skin',{data,finish:[.2,.7]})
    ws.command('ready',{ready:true})
  }
  for(const ws of active) {
    const state=await ws.waitFor('state',m=>m.phase==='seek')
    assert.ok(state.players.every(p=>p.pos && p.body))
    const seen=new Set()
    for(let i=0;i<maxPlayers;i++) {
      const skin=await ws.waitFor('skin')
      assert.ok(skins.has(skin.data))
      assert.deepEqual(skin.finish,[.2,.7])
      seen.add(skin.id)
    }
    assert.equal(seen.size,maxPlayers)
  }
  const guest=guests[0]
  guest.close()
  const offline=await host.waitFor('state',s=>s.players.some(p=>!p.online))
  const id=offline.players.find(p=>!p.online).id
  const returning=await open()
  returning.command('resume',{code,token:guest.ticket.token})
  const renewed=await returning.waitFor('joined')
  assert.notEqual(renewed.token,guest.ticket.token)
  const restored=await returning.waitFor('state')
  assert.equal(restored.me,id)
  assert.equal(restored.phase,'seek')
  assert.ok(skins.has((await returning.waitFor('skin')).data))
  const stale=await open()
  stale.command('resume',{code,token:guest.ticket.token})
  await stale.waitFor('expired')
  host.command('lobby')
  await returning.waitFor('state',m=>m.phase==='lobby')
  host.command('leave')
  const migrated=await returning.waitFor('state',s=>s.players.length===maxPlayers-1)
  assert.notEqual(migrated.host,full.host)
  assert.ok(migrated.players.find(p=>p.id===migrated.host)?.online)
  console.log('Passed 12-player room, capacity, chat isolation, paint, decoys, resume and host migration.')
} finally {
  for(const ws of clients) if(ws.readyState===WebSocket.OPEN) {
    ws.command('leave')
    ws.close()
  }
}
