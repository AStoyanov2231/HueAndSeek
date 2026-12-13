import { edge } from './levels.js'

export const colors = ['#89df31','#ff6883','#2dd4dd','#ffa32a','#ac83ff','#ffe143','#64a6ff','#ff895b']
export const modes = [
  { id: 'classic', name: 'Hide & Seek', info: 'Find every hider before time runs out. Swap sides each round.' },
  { id: 'switch', name: 'Tag Along', info: 'Each hider you catch joins the search. Be the last one hidden!' },
  { id: 'echo', name: 'Double Take', info: 'Everyone hides a decoy, then hunts the others. Score the most snaps and escapes.' },
  { id: 'memory', name: 'Sneak Peek', info: 'Seekers get a brief look at every disguise before the search.' },
  { id: 'cup', name: 'Color Cup', info: 'Lime and Berry trade roles on each map. Best team score across both sides wins.' }
]
export const poses = ['Stand', 'Sit', 'Sprawl', 'Star', 'Curl', 'Flop']
export const heights = [1.64,1.23,.82,1.65,.98,.69]
export const defaultRules = { map:0, mode:'classic', rounds:2, paint:75, seek:100, rotate:true }
export const limits = { rounds:Array.from({length:12},(_,i)=>i+1), paint:[30,45,60,75,90,120,180], seek:[45,60,75,90,100,120,150,180,240] }
export const maxPlayers = 12
export const step = 1/60, cooldown = 1250, pingDelay = 20000, chirpDelay = 10000
export const clamp = (x,lo,hi) => Math.max(lo,Math.min(x,hi))
export const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z)
export const diffAngle = (a,b) => Math.atan2(Math.sin(a-b),Math.cos(a-b))
export const timeText = sec => Math.floor(sec/60) + ':' + String(sec%60).padStart(2,'0')
export const inside = (o,x,z,r=0) => x>o.x0-r && x<o.x1+r && z>o.z0-r && z<o.z1+r
export function heightAt(map,x,z,r=0) {
  let floor=0
  for(const o of map.nearby(x,z)) if(o.top>floor && inside(o,x,z,r)) floor=o.top
  return floor
}
export const ceilingAt = (map,x,z,r=0) => map.ceilings.reduce((h,o)=>inside(o,x,z,r)?Math.min(h,o.y):h,
  map.theme.id==='orangery' && Math.max(Math.abs(x),Math.abs(z))<12?9.5-.0251*x*x:Infinity)
export const eyeHeight = p=>p.crouch?.79:1.41
export function spawnAt(map,i) {
  const x = map.spawn[0]+(i%4-1.5)*.84, z = map.spawn[1] + Math.floor(i/4)*.85
  return {x,y:heightAt(map,x,z,.32),z,vy:0,yaw:0,pitch:.036,a:Math.PI,pose:0,n:0,wall:null,crouch:false}
}

// Attach to the closest reachable face. A nearby picture acts as a convenient alignment guide.
export function attach(p,map,jumping=false) {
  let best=1.19,face
  for(const [index,o] of map.items.entries()) {
    if(o.h<1.64 || o.type==='stair' || o.top<p.y+.68 || o.y>p.y+1.6) continue
    const dx=p.x-clamp(p.x,o.x0,o.x1), dz=p.z-clamp(p.z,o.z0,o.z1)
    if((dx && dz) || (!dx && !dz)) continue
    const nx=Math.sign(dx), nz=Math.sign(dz)
    const d=Math.hypot(dx,dz)
    const facing=nx*Math.sin(p.yaw)+nz*Math.cos(p.yaw)
    if(jumping && (facing<.67 || d>.63)) continue
    const score=d-.36*facing
    if(d>1.17 || score>best) continue
    const x=p.x-dx+.37*nx,z=p.z-dz+.37*nz
    if(heightAt(map,x,z,.32)>p.y+.26) continue
    best=score
    face={index,nx,nz,x,z}
  }
  if(!face) return false
  const {index,nx,nz,x,z}=face
  p.x=x; p.z=z
  const ground=heightAt(map,x,z,.32)
  let y=Math.max(p.y,ground+.61)
  for(const [u,v,w,a,b] of map.pictures) {
    if(nx!==a || nz!==b || Math.hypot(x-u,z-w)>1.44 || v>p.y+3.12 || v<p.y+.38) continue
    const tx=nx?x:u,tz=nz?z:w
    if(heightAt(map,tx,tz,.32)>ground+.26 || !visible(map,{x,y:p.y+.92,z},{x:tx,y:v,z:tz})) continue
    p.x=tx; p.z=tz; y=v-.82
    break
  }
  p.y=Math.max(ground,Math.min(y,map.items[index].top-1.6,ceilingAt(map,p.x,p.z,.25)-1.66))
  p.a=Math.atan2(nx,nz)
  p.vy=0
  p.crouch=false
  p.wall={index,nx,nz}
  return true
}

// One fixed movement step, shared by local prediction, bots and the authoritative server.
export function move(p,input,map,dt=step) {
  const radius = .32
  const forward = input.f, side = input.s
  const mag = Math.hypot(forward,side)
  p.n=input.n
  p.yaw=input.yaw
  p.pitch=input.pitch
  p.crouch=!!input.crouch
  if(!p.wall && (input.attach || input.grab) && attach(p,map,!input.attach)) return
  if(p.wall) {
    if(input.attach) p.wall=null
    else {
      const {index,nx,nz}=p.wall,o=map.items[index]
      const x=p.x+nz*side*2.35*dt, z=p.z-nx*side*2.35*dt
      if((nx || (x>o.x0 && x<o.x1)) && (nz || (z>o.z0 && z<o.z1)) &&
          Math.max(Math.abs(x),Math.abs(z))<edge-radius && heightAt(map,x,z,radius)<=p.y+.03 && ceilingAt(map,x,z,.25)>=p.y+1.66) {
        p.x=x; p.z=z
      }
      const ground=heightAt(map,p.x,p.z,radius)
      const top=Math.min(o.top,ceilingAt(map,p.x,p.z,.25))-1.66
      p.y=clamp(p.y+forward*2.35*dt,ground,Math.max(ground,top))
      return
    }
  }
  const speed = (p.crouch ? 2.65 : input.run ? 7.35 : 5.1)*dt/Math.max(1,mag)
  const sin = Math.sin(input.yaw), cos = Math.cos(input.yaw)
  const dx = (side*cos - forward*sin)*speed, dz = (-forward*cos - side*sin)*speed
  if (mag > .03) p.a = Math.atan2(dx,dz)
  let floor = heightAt(map,p.x,p.z,radius)
  if (p.y <= floor+.001 && p.vy <= 0) p.vy = input.jump ? 8.95 : 0
  p.vy -= 21*dt
  const limit = edge-radius
  const x = clamp(p.x+dx,-limit,limit), z = clamp(p.z+dz,-limit,limit)
  const clear=(x,z)=>heightAt(map,x,z,radius)<=p.y+.26 && ceilingAt(map,x,z,.22)>=p.y+1.64
  if (clear(x,p.z)) p.x=x
  if (clear(p.x,z)) p.z=z
  floor = heightAt(map,p.x,p.z,radius)
  p.y += p.vy*dt
  const cap=ceilingAt(map,p.x,p.z,.22)-1.65
  if(p.y>cap) { p.y=cap; p.vy=Math.min(p.vy,0) }
  if (p.y<=floor) { p.y = floor; p.vy=0 }
}

// Distance along a segment to the first solid. Used for cameras and tag visibility.
export function obstruction(map,from,to,margin=0) {
  const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z
  const total=Math.hypot(dx,dy,dz)
  let first = 1
  for(const o of map.obstacles) {
    const x0=(o.x0-margin-from.x)/(dx||1e-10), x1=(o.x1+margin-from.x)/(dx||1e-10)
    const y0=(o.y-margin-from.y)/(dy||1e-10), y1=(o.top+margin-from.y)/(dy||1e-10)
    const z0=(o.z0-margin-from.z)/(dz||1e-10), z1=(o.z1+margin-from.z)/(dz||1e-10)
    const start=Math.max(Math.min(x0,x1),Math.min(y0,y1),Math.min(z0,z1))
    const end=Math.min(Math.max(x0,x1),Math.max(y0,y1),Math.max(z0,z1))
    if (start>=0 && start<first && start<=end) first=start
  }
  return first*total
}

export function visible(map,eye,point) {
  return obstruction(map,eye,point)+.045>=Math.hypot(point.x-eye.x,point.y-eye.y,point.z-eye.z)
}
