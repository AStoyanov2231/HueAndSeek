import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomBytes, randomInt } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { WebSocketServer, WebSocket } from 'ws'
import { Match } from './src/match.js'
import { colors, maxPlayers } from './src/rules.js'

await import('./build.js')
const dev=process.argv.includes('--dev')
const types={html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',json:'application/json',map:'application/json',woff2:'font/woff2',webp:'image/webp',svg:'image/svg+xml',txt:'text/plain',glb:'model/gltf-binary',wasm:'application/wasm'}
const cache=new Map()
const server=createServer(async (req,res)=>{
  let name=req.url.split('?')[0]
  if(name==='/') name='/index.html'
  const type=types[name.split('.').at(-1)]
  if(name==='/health') return res.end('ok')
  if(!['GET','HEAD'].includes(req.method) || !type || !/^\/[a-zA-Z0-9._-]+$/.test(name)) return res.writeHead(404).end()
  const gzip=type.startsWith('text/') && /\bgzip\b/.test(req.headers['accept-encoding']||'')
  const key=name+gzip
  try {
    let data=cache.get(key)
    if(!data) {
      const base=dev ? (/\.(html|css|webp|svg|glb)$/.test(name) ? 'public' : '.dev') : 'dist'
      data=await readFile(base+name)
      if(gzip) data=gzipSync(data)
      if(!dev) cache.set(key,data)
    }
    const staticAsset=/\.(glb|webp|woff2|wasm)$/.test(name)
    res.writeHead(200,{'Content-Type':type, 'Content-Length':data.length,'Cache-Control':!dev && staticAsset?'public, max-age=3600':'no-cache','Vary':'Accept-Encoding',
      'X-Content-Type-Options':'nosniff',...(gzip ? {'Content-Encoding':'gzip'}:{})})
    res.end(data)
  } catch { res.writeHead(404).end() }
})
const sockets=new WebSocketServer({server,path:'/play',maxPayload:200_000,perMessageDeflate:{threshold:2048}})
const rooms=new Map()
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
function newCode() {
  let code
  do { code=Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join('') } while(rooms.has(code))
  return code
}
sockets.on('connection',(ws,req)=>{
  if(process.env.GAME_ORIGIN && req.headers.origin!==process.env.GAME_ORIGIN) return ws.close(1008)
  let room,p, windowStart=Date.now(), packets=0, bytes=0
  const send=message=>{
    if(ws.readyState!==WebSocket.OPEN) return
    if(ws.bufferedAmount>4_000_000) return ws.terminate()
    if(message.type==='frame' && ws.bufferedAmount>400_000) return
    ws.send(JSON.stringify(message))
    if(message.type==='removed' || message.type==='expired') { room=null; p=null }
  }
  const fail=message=>send({type:'error',message})
  ws.live=true
  ws.on('pong',()=>ws.live=true)
  ws.on('error',()=>ws.terminate())
  ws.on('close',()=>{
    if(!p || p.send!==send) return
    p.send=null
    p.offlineAt=Date.now()
    room.elect()
    room.sync()
  })
  ws.on('message',raw=>{
    const now=Date.now()
    if(now-windowStart>=1000) { packets=bytes=0; windowStart=now }
    if(++packets>100 || (bytes+=raw.length)>1_500_000) return ws.close(1008)
    let m
    try { m=JSON.parse(raw.toString()) } catch { return }
    if(!m || typeof m.type!=='string') return
    if(m.type==='beat') return send({type:'beat',time:now})
    if(p) {
      if(p.send!==send) return ws.close()
      room.command(p,m,now)
      if(m.type==='leave') { room=null; p=null; send({type:'left'}) }
      return
    }
    if(!['create','join','resume'].includes(m.type)) return
    if(m.type==='resume') {
      room=rooms.get(m.code)
      p=room?.players.find(q=>!q.bot && q.token===m.token)
      if(!p) return send({type:'expired'})
      p.send?.({type:'expired'})
      p.token=randomBytes(20).toString('hex')
      p.send=send
      room.elect()
    } else {
      const name=(typeof m.name==='string' ? m.name : '').replace(/[\p{C}<>]/gu,'').trim().slice(0,16)
      const tint=Number.isInteger(m.tint) && colors[m.tint] ? m.tint : 0
      if(!name) return fail('Pick a nickname first.')
      if(m.type==='create') {
        room=new Match(newCode())
        rooms.set(room.code,room)
      } else {
        room=rooms.get(m.code)
        if(!room) return fail('Room not found. Check the code.')
        if(room.phase!=='lobby') return fail('Match in progress. Ask the host to return to the lobby.')
        if(room.players.length>=maxPlayers) return fail('That room is full.')
      }
      p=room.add(name,tint,send)
      p.token=randomBytes(20).toString('hex')
    }
    send({type:'joined',code:room.code,token:p.token})
    room.sync(m.type==='resume',p)
    for(const q of room.players) if(q.send && p!==q) room.sync(false,q)
  })
})

setInterval(()=>{
  const now=Date.now()
  for(const [code,room] of rooms) {
    for(const p of room.players) if(!p.bot && !p.send && now-p.offlineAt>30000) room.remove(p,now)
    if(!room.players.some(p=>!p.bot)) rooms.delete(code)
    else room.tick(now)
  }
},50)
setInterval(()=>{
  for(const ws of sockets.clients) {
    if(!ws.live) ws.terminate()
    else { ws.live=false; ws.ping() }
  }
},15000)

const port=Number(process.env.PORT||3000)
server.listen(port,process.env.HOST || (dev?'127.0.0.1':'0.0.0.0'),()=>console.log('Hue & Seek   http://localhost:'+server.address().port))
