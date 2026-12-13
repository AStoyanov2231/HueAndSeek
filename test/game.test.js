import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { levels,mapFor } from '../src/levels.js'
import { Match } from '../src/match.js'
import { Actor } from '../src/actor.js'
import { attach,ceilingAt,eyeHeight,heightAt,maxPlayers,move,spawnAt,visible,pingDelay,chirpDelay } from '../src/rules.js'
import { botSpot,contrast } from '../src/bots.js'

const now=1_000_000
function setup(mode='classic',teams=['hide','seek']) {
  const match=new Match('TESTME')
  match.rules.mode=mode
  const players=teams.map((team,i)=>{
    const messages=[]
    const p=match.add('Player '+i,i%8,m=>messages.push(structuredClone(m)),team)
    p.messages=messages
    p.last=type=>messages.findLast(m=>m.type===type)
    p.sendCommand=(type,data={},t=now)=>match.command(p,{type,...data},t)
    return p
  })
  return [match,...players]
}
function snap(shooter,target,time) {
  const b=target.body
  shooter.sendCommand('snap',{id:target.id,x:b.x,y:b.y+.91,z:b.z},time)
}
function walk(p,map,steps,options={}) {
  for(let i=0;i<steps;i++) move(p,{f:1,s:0,pitch:0,yaw:0,n:p.n+1,...options},map)
}

test('every selectable map has a preview, valid bot spots and 12 clear spawns',()=>{
  assert.equal(new Set(levels.map(t=>t.id)).size,levels.length)
  for(const [index,theme] of levels.entries()) {
    const map=mapFor(index)
    assert.ok(existsSync('public/'+theme.id+'.webp'))
    assert.ok(existsSync('public/'+theme.id+'.glb'))
    assert.ok(map.pictures.length>0)
    const spots=[]
    for(let i=0;i<maxPlayers;i++) {
      const p=spawnAt(map,i)
      assert.equal(p.y,0,theme.id)
      assert.ok(Math.abs(p.x)<12 && Math.abs(p.z)<12)
      const b=botSpot(map,spots)
      assert.equal(heightAt(map,b.x,b.z,.32),b.y)
      assert.match(b.color,/^#[a-f0-9]{6}$/i)
      spots.push(b)
    }
  }
})

test('stairs lead up to the ballroom balcony and the back wall blocks movement and sight',()=>{
  const map=mapFor(0), p=spawnAt(map,0)
  walk(p,map,260)
  assert.equal(p.y,3.14)
  assert.ok(p.z>-8 && p.z<-7)
  const eye={x:p.x,y:p.y+eyeHeight(p),z:p.z}
  assert.equal(visible(map,eye,{x:p.x,y:3.4,z:-10}),false)
  assert.equal(visible(map,eye,{x:0,y:4.7,z:-6}),true)
})

test('jump, crouch, land and clamp movement below a low ceiling',()=>{
  const map=mapFor(0), p={...spawnAt(map,0),x:10,z:8}
  walk(p,map,1,{jump:true,f:0})
  assert.ok(p.vy>0)
  for(let i=0;i<64;i++) {
    walk(p,map,1,{f:0})
    assert.ok(p.y+1.64<=ceilingAt(map,p.x,p.z))
  }
  assert.equal(p.y,0)
  const h=eyeHeight(p)
  walk(p,map,1,{crouch:true})
  assert.ok(eyeHeight(p)<h)
})

test('both gallery doors have room to walk through and on to the laundry',()=>{
  const map=mapFor(0)
  for(const s of [-1,1]) {
    const p={...spawnAt(map,0),x:0,z:6.1}
    walk(p,map,120,{f:0,s})
    assert.ok(p.x*s>10)
    walk(p,map,190)
    assert.ok(p.z < -9.5)
  }
})

test('wall attachment snaps to a picture, allows climbing and survives lock-in',()=>{
  const [m,hunterTarget]=setup()
  m.start(now)
  assert.equal(attach(hunterTarget.pos,m.map),false)
  Object.assign(hunterTarget.pos,{x:11.54,z:6.83})
  hunterTarget.sendCommand('move',{s:0,f:0,yaw:0,pitch:0,attach:true,n:1})
  assert.equal(hunterTarget.pos.z,6.9)
  assert.equal(hunterTarget.pos.y,1.419)
  walk(hunterTarget.pos,m.map,5)
  const y=hunterTarget.pos.y
  assert.ok(y>1.5)
  hunterTarget.sendCommand('ready',{ready:true})
  assert.ok(hunterTarget.body.wall)
  assert.equal(hunterTarget.body.wall.nx,-1)
  assert.equal(hunterTarget.body.y,y)
  walk(hunterTarget.pos,m.map,1,{attach:true})
  assert.equal(hunterTarget.pos.wall,null)
})

test('mannequins preserve paint across poses, snapshots and reconnects',()=>{
  for(const [map] of levels.entries()) {
    const [m,h,s]=setup()
    m.rules.map=map
    m.start(now)
    const a=new Actor(),b=new Actor()
    a.fill('#aabbcc')
    a.root.updateMatrixWorld()
    const pos=a.parts[1].position.clone()
    pos.z+=.178
    a.paint(pos,.11,'#351245')
    assert.ok(a.bytes.includes(0x35))
    const data=a.encode()
    a.pose(3)
    assert.equal(a.encode(),data)
    h.sendCommand('skin',{data,finish:[.28,.6]})
    h.sendCommand('skin',{data:'AAAA'})
    assert.equal(h.skin,data)
    assert.equal(s.last('skin'),undefined)
    m.sync(true,h)
    assert.equal(h.last('skin').data,data)
    h.sendCommand('ready',{ready:true})
    assert.equal(s.last('state').players[0].body.painted,true)
    b.decode(s.last('skin').data,s.last('skin').finish)
    assert.deepEqual(b.bytes,a.bytes)
    assert.deepEqual(b.finish.toArray(),[.28,.6])
    a.dispose(); b.dispose()
  }
})

test('only the host controls rule changes, bots, starting, and other teams',()=>{
  const [m,h,s]=setup()
  s.sendCommand('set',{key:'map',value:1})
  s.sendCommand('start')
  s.sendCommand('bot',{team:'hide'})
  assert.equal(m.rules.map,0)
  assert.equal(m.phase,'lobby')
  assert.equal(m.players.length,2)
  h.sendCommand('set',{key:'map',value:100})
  h.sendCommand('set',{key:'paint',value:0})
  assert.equal(m.rules.map,0)
  assert.equal(m.rules.paint,75)
  h.sendCommand('team',{id:s.id,team:'hide'})
  h.sendCommand('start')
  assert.match(h.last('error').message,/Both teams/)
  for(let i=0;i<maxPlayers;i++) h.sendCommand('bot',{team:'seek'})
  assert.equal(m.players.length,maxPlayers)
  h.sendCommand('start')
  assert.equal(m.phase,'paint')
  s.sendCommand('lobby')
  assert.equal(m.phase,'paint')
})

test('before the search, only teammates see movement and fresh paint',()=>{
  const [m,h,s,a]=setup('classic',['hide','seek','hide'])
  m.start(now)
  m.tick(now+50)
  assert.deepEqual(h.last('frame').list.map(([id])=>id),[h.id,a.id])
  assert.deepEqual(s.last('frame').list.map(([id])=>id),[s.id])
  assert.equal(s.last('state').players[0].pos,undefined)
  const model=new Actor()
  model.fill('#405691')
  h.sendCommand('skin',{data:model.encode()})
  assert.ok(a.last('skin'))
  assert.equal(s.last('skin'),undefined)
  h.sendCommand('ready',{ready:true})
  const z=h.pos.z
  h.sendCommand('move',{s:0,f:1,yaw:0,pitch:0,n:1})
  assert.equal(h.pos.z,z)
  h.sendCommand('ready',{ready:false})
  assert.equal(h.ready,false)
  m.tick(m.ends)
  assert.equal(m.phase,'seek')
  assert.equal(s.last('skin').data,h.skin)
})

test('movement packets are bounded and clients cannot tag through walls or during cooldown',()=>{
  const [m,h,s]=setup()
  m.start(now)
  Object.assign(h.pos,{x:10,z:1})
  h.sendCommand('ready',{ready:true})
  const z=s.pos.z
  for(let n=1;n<80;n++) s.sendCommand('move',{s:0,f:1,pitch:0,yaw:0,n})
  assert.ok(z-s.pos.z<.51)
  s.sendCommand('move',{s:4,f:2,pitch:0,yaw:0,n:80})
  assert.equal(s.pos.n,79)
  Object.assign(s.pos,{x:6,z:1})
  snap(s,h,now+500)
  assert.equal(s.tags,0)
  assert.ok(s.last('miss'))
  Object.assign(s.pos,{x:10,z:2})
  snap(s,h,now+600)
  assert.equal(s.tags,0)
  snap(s,h,now+2000)
  assert.equal(s.tags,1)
  assert.equal(m.phase,'results')
  assert.equal(m.winner,'seek')
  assert.equal(s.points,150)
})

test('classic round expires, grants an optional chirp bonus, swaps roles and rotates maps',()=>{
  const [m,h,s]=setup()
  m.start(now)
  m.tick(m.ends)
  h.sendCommand('chirp',{},m.began+4)
  h.sendCommand('chirp',{},m.began+15)
  assert.equal(h.chirpAt,m.began+4+chirpDelay)
  assert.equal(s.messages.filter(msg=>msg.type==='chirp').length,1)
  s.sendCommand('ping',{},m.began+100)
  assert.equal(s.last('ping'),undefined)
  s.sendCommand('ping',{},m.began+14000)
  assert.ok(Number.isFinite(s.last('ping').yaw))
  assert.equal(s.pingAt,m.began+14000+pingDelay)
  m.tick(m.ends)
  assert.equal(m.winner,'hide')
  assert.equal(h.points,175)
  m.tick(m.ends)
  assert.equal(m.round,2)
  assert.equal(h.role,'seek')
  assert.equal(s.role,'hide')
  assert.equal(m.stage,1)
})

test('Tag Along converts a caught player who can finish the search',()=>{
  const [m,h,s,a]=setup('switch',['hide','seek','hide'])
  m.start(now)
  assert.equal(m.canSee(h,a),false)
  m.freeze(now)
  snap(s,h,now)
  assert.ok(m.hunting(h))
  assert.equal(m.hidden().length,1)
  snap(h,a,now+350)
  assert.equal(h.tags,1)
  assert.equal(m.phase,'results')
})

test('Double Take gives everyone a decoy, disallows self-tags and keeps caught players active',()=>{
  const [m,a,b]=setup('echo')
  m.start(now)
  assert.equal(a.role,b.role)
  m.freeze(now)
  snap(a,a,now)
  assert.equal(a.tags,0)
  snap(a,b,now+2000)
  assert.equal(b.found,a.id)
  assert.ok(m.hunting(b))
  snap(b,a,now+2500)
  assert.equal(m.phase,'results')
  assert.equal(a.points,b.points)
})

test('Sneak Peek shows only the disguises before revealing locations',()=>{
  const [m,h,s]=setup('memory')
  m.start(now)
  h.sendCommand('pose',{pose:2,angle:1.75})
  h.sendCommand('ready',{ready:true})
  assert.equal(m.phase,'preview')
  const shown=s.last('state').players[0]
  assert.equal(shown.body.pose,2)
  assert.equal(shown.body.x,undefined)
  assert.equal(shown.pos,undefined)
  m.tick(m.ends)
  assert.equal(m.phase,'seek')
  assert.equal(s.last('state').players[0].body.x,h.pos.x)
})

test('Color Cup uses the same stage for both sides, tracks teams and concludes after the last pair',()=>{
  const [m,h,s]=setup('cup')
  m.rules.rounds=1
  m.start(now)
  m.freeze(now)
  m.tick(m.ends)
  assert.deepEqual(m.cup,{hide:100,seek:0})
  m.tick(m.ends)
  assert.equal(m.stage,0)
  assert.equal(s.role,'hide')
  m.freeze(now+200000)
  snap(h,s,now+210000)
  assert.deepEqual(m.cup,{hide:200,seek:0})
  assert.equal(m.ends,0)
  assert.equal(m.phase,'results')
})

test('departures migrate the host and never start a second round without an opponent',()=>{
  const [m,h,s]=setup()
  m.start(now)
  m.freeze(now)
  m.tick(m.ends)
  const next=m.ends
  h.sendCommand('leave')
  m.tick(next)
  assert.equal(m.host,s.id)
  assert.equal(m.phase,'lobby')
})

test('one full rotation visits each map once and stops at the final score',()=>{
  const [m,host]=setup()
  host.sendCommand('set',{key:'map',value:levels.length-1})
  host.sendCommand('set',{key:'rounds',value:levels.length})
  host.sendCommand('start')
  const visited=new Set()
  for(let i=0;i<levels.length;i++) {
    assert.equal(m.phase,'paint')
    assert.equal(m.stage,(levels.length-1+i)%levels.length)
    visited.add(m.stage)
    m.tick(m.ends)
    m.tick(m.ends)
    assert.equal(m.phase,'results')
    m.tick(m.ends || Number.MAX_SAFE_INTEGER)
  }
  assert.equal(visited.size,levels.length)
  assert.equal(m.phase,'results')
  assert.equal(m.ends,0)
})

test('a disguised wall player is less conspicuous to bots than a blank one',()=>{
  const map=mapFor(0),body={x:.25,y:1.8,z:11.61}
  const a=new Actor()
  a.fill('#502c1c')
  assert.ok(contrast(map,body,a.encode())<contrast(map,body,null))
})
