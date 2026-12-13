import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { edge,levels,mapFor } from '../src/levels.js'
import { Match } from '../src/match.js'
import { attach,canCopy,copyProp,setProp,sizeOf,wallDepth,hitsProp,ceilingAt,eyeHeight,heightAt,maxPlayers,move,spawnAt,step,visible,pingDelay,chirpDelay } from '../src/rules.js'
import { botSpot } from '../src/bots.js'

const now=1_000_000
function setup(mode='classic',teams=['hide','seek']) {
  const match=new Match('TESTME')
  match.rules.mode=mode
  const players=teams.map((team,i)=>{
    const messages=[]
    const p=match.add('Player '+i,i%8,m=>messages.push(structuredClone(m)),team)
    p.match=match
    p.messages=messages
    p.last=type=>messages.findLast(m=>m.type===type)
    p.sendCommand=(type,data={},t=now)=>match.command(p,{type,...data},t)
    return p
  })
  return [match,...players]
}
function snap(shooter,target,time) {
  const b=target.body
  shooter.sendCommand('snap',{id:target.id,x:b.x,y:b.y+target.match.map.props[b.prop].h*.5,z:b.z},time)
}
function walk(p,map,steps,options={}) {
  for(let i=0;i<steps;i++) move(p,{f:1,s:0,pitch:0,yaw:0,n:p.n+1,...options},map)
}

test('every selectable map has a preview, valid bot spots and 12 clear spawns',()=>{
  assert.deepEqual(levels.map(t=>t.id),['manor','library','orangery','theatre','station'])
  for(const [index,theme] of levels.entries()) {
    const map=mapFor(index)
    assert.ok(existsSync('public/'+theme.id+'.webp'))
    assert.ok(existsSync('public/'+theme.id+'.glb'))
    assert.ok(map.pictures.length>0)
    for(const o of map.props) {
      assert.equal(o.reach.length,24)
      assert.ok(Math.abs((o.reach[0]+o.reach[12])*.001-o.w)<.002)
      assert.ok(Math.abs((o.reach[6]+o.reach[18])*.001-o.d)<.002)
    }
    const spots=[]
    for(let i=0;i<maxPlayers;i++) {
      const p=spawnAt(map,i)
      assert.equal(p.y,0,theme.id)
      assert.ok(Math.abs(p.x)<12 && Math.abs(p.z)<12)
      const b=botSpot(map,spots)
      const {rx,rz,h}=sizeOf(map,b)
      assert.equal(heightAt(map,b.x,b.z,rx,rz),b.y)
      assert.ok(b.y+h<ceilingAt(map,b.x,b.z,rx,rz))
      assert.ok(map.props[b.prop])
      assert.ok(map.props.some(o=>copyProp({...p},map,o.id)))
      spots.push(b)
    }
  }
})

test('all wings, named rooms and connecting doors are reachable on foot',()=>{
  const width=edge*8+1
  for(const [index,theme] of levels.entries()) {
    const map=mapFor(index)
    const cell=(x,z)=>Math.round((x+edge)*4)+width*Math.round((z+edge)*4)
    const x=i=>i%width/4-edge, z=i=>Math.floor(i/width)/4-edge
    const start=cell(...map.spawn), visited=new Set([start])
    const queue=[start]
    for(let i=0;i<queue.length;i++) {
      const j=queue[i],y=heightAt(map,x(j),z(j),.32)
      for(const k of [j+1,j-1,j+width,j-width]) {
        if(visited.has(k) || Math.max(Math.abs(x(k)),Math.abs(z(k)))>edge-.32) continue
        const floor=heightAt(map,x(k),z(k),.32)
        if(floor>y+.26 || floor+1.64>ceilingAt(map,x(k),z(k),.22)) continue
        visited.add(k)
        queue.push(k)
      }
    }
    assert.ok(visited.size/16>960,theme.id+' lost playable space')
    assert.ok(map.areas.length>=12)
    for(const a of map.areas) {
      assert.ok(queue.some(i=>x(i)>a.x0+1 && x(i)<a.x1-1 && z(i)>a.z0+1 && z(i)<a.z1-1),a.name)
    }
    for(const [,,u,v] of map.doors) assert.ok(visited.has(cell(u,v)),theme.id+' door '+u+', '+v)
  }
})

test('one second of walking agrees with server movement, including batched inputs',()=>{
  const [m,h]=setup()
  m.start(now)
  const predicted=structuredClone(h.pos)
  const start=predicted.z
  for(let n=1;n<=60;n++) {
    const input={f:1,s:0,pitch:0,yaw:0,n}
    move(predicted,input,m.map)
    h.sendCommand('move',input,now+Math.ceil(n/3)*50)
  }
  assert.equal(step,1/60)
  assert.ok(Math.abs(start-predicted.z-5.1)<.001)
  assert.deepEqual(predicted,h.pos)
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

test('train windows hold the mannequin against the glass while the three doors stay clear',()=>{
  const map=mapFor(4)
  const player=z=>({...spawnAt(map,0),x:-7.044,z,yaw:Math.PI/2})
  const p=player(-1.7)
  walk(p,map,5,{yaw:p.yaw})
  walk(p,map,1,{yaw:p.yaw,jump:true,grab:true})
  assert.equal(map.items[p.wall.index].type,'train')
  const y=p.y
  walk(p,map,20,{yaw:p.yaw})
  assert.ok(p.y>y+.7)
  // The pane is at x = -7.7785 and the torso extends 16 cm behind its pivot.
  assert.ok(Math.abs((p.x-.16)-(-7.7785))<.035)
  assert.ok(visible(map,{x:-6,y:1.55,z:p.z},{x:p.x,y:p.y+.8,z:p.z},p.wall))
  assert.ok(!visible(map,{x:-9,y:1.55,z:p.z},{x:p.x,y:p.y+.8,z:p.z},p.wall))
  walk(p,map,1,{f:0,yaw:p.yaw,attach:true})
  walk(p,map,35,{f:0,yaw:p.yaw})
  assert.equal(p.wall,null)
  assert.equal(p.y,0)
  for(const z of [-4.824,1.424,7.672]) {
    const passenger=player(z)
    assert.ok(!attach(passenger,map))
    walk(passenger,map,27,{yaw:passenger.yaw})
    assert.ok(passenger.x< -9)
    assert.equal(passenger.y,.14)
  }
})

test('copying uses nearby props only and keeps position, angle and model across state updates',()=>{
  const [m,h,s]=setup()
  m.start(now)
  const map=m.map,p=h.pos
  const chair=map.props.find(o=>o.name==='Dining chair' && canCopy(map,p,o))
  const far=map.props.find(o=>o.z< -10)
  for(const prop of [far.id,-1,0.5,'1',null,map.props.length]) h.sendCommand('copy',{prop})
  assert.equal(p.prop,null)
  s.sendCommand('copy',{prop:chair.id})
  assert.equal(s.pos.prop,null)
  h.sendCommand('copy',{prop:chair.id})
  assert.equal(h.last('form').pos.prop,chair.id)
  h.sendCommand('turn',{dir:1})
  h.sendCommand('turn',{dir:91})
  assert.equal(p.a,Math.PI/12)
  m.sync()
  assert.deepEqual(h.last('state').players[0].pos,p)
  assert.equal(s.last('state').players[0].pos,undefined)
  h.sendCommand('reset')
  assert.equal(p.prop,null)
  h.sendCommand('copy',{prop:chair.id})
  h.sendCommand('turn',{dir:-1})
  h.sendCommand('ready',{ready:true})
  m.sync()
  const {body}=s.last('state').players[0]
  assert.equal(body.prop,chair.id)
  assert.equal(body.a,-Math.PI/12)
  assert.ok(hitsProp(map,body,{x:body.x,y:body.y+.25,z:body.z}))
  assert.ok(!hitsProp(map,body,{x:body.x+1,y:body.y+.25,z:body.z}))
  assert.ok(!hitsProp(map,body,{x:body.x,y:body.y+chair.h+.5,z:body.z}))
})

test('props respect walls and ceilings even while turning',()=>{
  const map=mapFor(0),p=spawnAt(map,0)
  const item=map.props.find(o=>o.name==='Grand piano')
  const solid={type:'wall',y:0,top:4,x0:-5,x1:5,z0:4,z1:5}
  assert.equal(canCopy({...map,obstacles:[solid]},p,{x:p.x,y:0,z:3,h:1}),false)
  const roof={x0:-20,x1:20,z0:-20,z1:20,y:.55}
  assert.equal(setProp(p,{...map,ceilings:[roof]},item.id),false)
  assert.equal(p.prop,null)
  assert.ok(setProp(p,map,item.id))
  const {rx,rz}=sizeOf(map,p)
  assert.ok(rx>1 || rz>1)
  assert.deepEqual(sizeOf(map,{...p,a:Math.PI/2}).rx,rz)
  walk(p,map,100,{yaw:Math.PI})
  assert.ok(p.z<=edge-rz)
  assert.ok(heightAt(map,p.x,p.z,rx,rz)<=p.y+.01)
})

test('a visible sofa cannot replace a small prop in a cramped gap',()=>{
  const map=mapFor(0),p={...spawnAt(map,0),x:2.75,z:10}
  const sofa=map.props.find(o=>o.name==='Leather sofa' && o.x>0 && o.z>10 && o.z<12)
  const bottle=map.props.find(o=>o.name==='Bottle')
  assert.ok(setProp(p,map,bottle.id))
  const before=structuredClone(p)
  assert.ok(canCopy(map,p,sofa))
  assert.equal(copyProp(p,map,sofa.id),false)
  assert.deepEqual(p,before)
})

test('a copied suitcase stays in contact with the train when climbing, turning and dropping',()=>{
  const map=mapFor(4),p=spawnAt(map,0)
  Object.assign(p,{x:-7.04,z:-1.7,yaw:Math.PI/2})
  assert.ok(attach(p,map))
  const item=map.props.find(o=>o.name==='Suitcase')
  walk(p,map,16)
  for(const model of [item,map.props.find(o=>o.name==='Bottle')]) {
    for(let i=0;i<24;i++) {
      assert.ok(setProp(p,map,model.id,i*Math.PI/12))
      const contact=p.x-wallDepth(sizeOf(map,p),p.wall)
      assert.ok(Math.abs(contact-(-7.7785))<.055,model.name+' at '+i*15+' degrees')
    }
  }
  walk(p,map,1,{attach:true,f:0})
  walk(p,map,90,{f:0})
  assert.equal(p.wall,null)
  assert.equal(p.y,0)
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
  h.sendCommand('set',{key:'hide',value:0})
  assert.equal(m.rules.map,0)
  assert.equal(m.rules.hide,60)
  h.sendCommand('team',{id:s.id,team:'hide'})
  h.sendCommand('start')
  assert.match(h.last('error').message,/Both teams/)
  for(let i=0;i<maxPlayers;i++) h.sendCommand('bot',{team:'seek'})
  assert.equal(m.players.length,maxPlayers)
  h.sendCommand('start')
  assert.equal(m.phase,'hide')
  s.sendCommand('lobby')
  assert.equal(m.phase,'hide')
})

test('room controls apply consecutive adjustments to the latest shared rules',()=>{
  const [m,h,s]=setup()
  const adjust=(key,delta)=>h.sendCommand('adjust',{key,delta})
  s.sendCommand('adjust',{key:'map',delta:1})
  assert.equal(m.rules.map,0)
  adjust('map',-1)
  assert.equal(s.last('state').rules.map,4)
  adjust('map',1)
  for(let i=0;i<3;i++) adjust('hide',1)
  for(let i=0;i<14;i++) adjust('rounds',-1)
  adjust('seek',-1)
  adjust('map',5)
  assert.deepEqual(m.rules,{map:0,mode:'classic',rounds:1,hide:120,seek:90,rotate:true})
  assert.deepEqual(h.last('state').rules,s.last('state').rules)
})

test('before the search, only teammates see movement and copied props',()=>{
  const [m,h,s,a]=setup('classic',['hide','seek','hide'])
  m.start(now)
  m.tick(now+50)
  assert.deepEqual(h.last('frame').list.map(([id])=>id),[h.id,a.id])
  assert.deepEqual(s.last('frame').list.map(([id])=>id),[s.id])
  assert.equal(s.last('state').players[0].pos,undefined)
  const item=m.map.props.find(o=>copyProp({...h.pos},m.map,o.id))
  h.sendCommand('copy',{prop:item.id})
  m.tick(now+100)
  assert.equal(a.last('frame').list[0][1].prop,item.id)
  assert.equal(s.last('frame').list.length,1)
  h.sendCommand('ready',{ready:true})
  const z=h.pos.z
  h.sendCommand('move',{s:0,f:1,yaw:0,pitch:0,n:1})
  assert.equal(h.pos.z,z)
  h.sendCommand('ready',{ready:false})
  assert.equal(h.ready,false)
  m.tick(m.ends)
  assert.equal(m.phase,'seek')
  assert.equal(s.last('state').players[0].body.prop,item.id)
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

test('live hiders can unlock, move, change props and lock again without becoming the blank avatar',()=>{
  for(const mode of ['classic','switch','cup','memory']) {
    const [m,h,s]=setup(mode)
    m.start(now)
    m.freeze(now)
    if(m.phase==='preview') m.tick(m.ends)
    const start=h.pos.z
    h.sendCommand('ready',{ready:false})
    h.sendCommand('move',{f:1,s:0,pitch:0,yaw:0,n:1},m.began+20)
    if(mode==='memory') {
      assert.equal(h.ready,true)
      assert.equal(h.pos.z,start)
      continue
    }
    assert.ok(h.pos.z<start)
    assert.equal(h.pos.z,h.body.z)
    const item=m.map.props.find(o=>o.id!==h.pos.prop && copyProp({...h.pos},m.map,o.id))
    h.sendCommand('copy',{prop:item.id})
    h.sendCommand('reset')
    assert.equal(h.body.prop,item.id)
    m.tick(m.began+50)
    assert.equal(s.last('frame').list[0][1].prop,item.id)
    h.sendCommand('ready',{ready:true})
    assert.equal(s.last('state').players[0].body.z,h.pos.z)
    assert.equal(h.ready,true)
    const locked=h.pos.z
    h.sendCommand('move',{f:1,s:0,pitch:0,yaw:0,n:2},m.began+90)
    assert.equal(h.body.z,locked)
  }
})

test('a moving prop can be photographed at a recently displayed position only briefly',()=>{
  for(const delay of [135,270,450]) {
    const [m,h,s]=setup()
    m.start(now)
    m.freeze(now)
    h.sendCommand('ready',{ready:false})
    m.tick(now+50)
    const last=h.body
    for(let n=1;17*n<=delay;n++) {
      h.sendCommand('move',{s:0,f:1,yaw:0,pitch:0,n},now+50+17*n)
      if(n%3===0) m.tick(now+50+17*n)
    }
    const hit={x:last.x,y:last.y+.18,z:last.z}
    assert.ok(!hitsProp(m.map,h.body,hit))
    s.sendCommand('snap',{...hit,id:h.id},now+50+delay)
    assert.equal(s.tags,delay===450?0:1)
  }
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
  const item=m.map.props.find(o=>copyProp({...h.pos},m.map,o.id))
  h.sendCommand('copy',{prop:item.id})
  h.sendCommand('ready',{ready:true})
  assert.equal(m.phase,'preview')
  const shown=s.last('state').players[0]
  assert.deepEqual(shown.body,{prop:item.id})
  assert.equal(shown.body.x,undefined)
  assert.equal(shown.pos,undefined)
  m.tick(m.ends)
  assert.equal(m.phase,'seek')
  assert.equal(s.last('state').players[0].body.x,h.pos.x)
})

test('Team Cup uses the same stage for both sides, tracks teams and concludes after the last pair',()=>{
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
    assert.equal(m.phase,'hide')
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

test('an expired hiding clock gives every unprepared player a valid local prop',()=>{
  for(const [map] of levels.entries()) {
    const [m,h]=setup()
    m.rules.map=map
    m.start(now)
    m.tick(m.ends)
    assert.ok(m.map.props[h.body.prop])
    const {rx,rz}=sizeOf(m.map,h.body)
    assert.equal(h.body.y,heightAt(m.map,h.body.x,h.body.z,rx,rz))
  }

})
