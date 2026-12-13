import { edge } from './levels.js'

export const colors = ['#89df31','#ff6883','#2dd4dd','#ffa32a','#ac83ff','#ffe143','#64a6ff','#ff895b']
export const modes = [
  { id: 'classic', name: 'Prop Hunt', info: 'Copy a prop and hide. Move or switch disguises mid-hunt. Seekers win by photographing every hider.' },
  { id: 'switch', name: 'Tag Along', info: 'Each hider you catch joins the search. Be the last one hidden!' },
  { id: 'echo', name: 'Double Take', info: 'Everyone hides a decoy, then hunts the others. Score the most snaps and escapes.' },
  { id: 'memory', name: 'Sneak Peek', info: 'Seekers get a brief look at every disguise before the search.' },
  { id: 'cup', name: 'Team Cup', info: 'Lime and Berry trade roles on each map. Best team score across both sides wins.' }
]
export const canRelocate=(mode,p)=>p.role==='hide' && !p.found && ['classic','switch','cup'].includes(mode)
export const copyRange = 8
export const defaultRules = { map:0, mode:'classic', rounds:2, hide:60, seek:100, rotate:true }
export const limits = { rounds:Array.from({length:12},(_,i)=>i+1), hide:[30,45,60,75,90,120,180], seek:[45,60,75,90,100,120,150,180,240] }
export const maxPlayers = 12
export const step = 1/60, cooldown = 1250, pingDelay = 20000, chirpDelay = 10000
export const clamp = (x,lo,hi) => Math.max(lo,Math.min(x,hi))
export const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z)
export const diffAngle = (a,b) => Math.atan2(Math.sin(a-b),Math.cos(a-b))
export const timeText = sec => Math.floor(sec/60) + ':' + String(sec%60).padStart(2,'0')
export const inside = (o,x,z,rx=0,rz=rx) => x>o.x0-rx && x<o.x1+rx && z>o.z0-rz && z<o.z1+rz
export function heightAt(map,x,z,rx=0,rz=rx) {
  let floor=0
  for(const o of map.nearby(x,z)) if(o.top>floor && inside(o,x,z,rx,rz)) floor=o.top
  return floor
}
export const ceilingAt = (map,x,z,rx=0,rz=rx) => map.ceilings.reduce((h,o)=>inside(o,x,z,rx,rz)?Math.min(h,o.y):h,
  map.theme.id==='orangery' && Math.max(Math.abs(x),Math.abs(z))<12?9.5-.0251*x*x:Infinity)
export const eyeHeight=(p,map)=>p.prop!=null?clamp(map.props[p.prop].h*.88,.36,1.72):p.crouch?.79:1.41
const human={rx:.32,rz:.32,h:1.64}
export function sizeOf(map,p) {
  const prop=map.props[p.prop]
  if(!prop) return human
  const {h,reach}=prop
  const k=(Math.round(p.a*12/Math.PI)%24+24)%24
  const rx=Math.max(115,reach[k],reach[(k+12)%24])*.001
  const rz=Math.max(115,reach[(k+6)%24],reach[(k+18)%24])*.001
  return {rx,rz,h,reach,k}
}

// A wall touches the backmost vertex, even on a round or asymmetric model.
export function wallDepth(shape,{nx,nz}) {
  if(shape===human) return .146
  const side=nx>0?12:nx<0?0:nz>0?18:6
  return shape.reach[(shape.k+side)%24]*.001
}
export function spawnAt(map,i) {
  const x = map.spawn[0]+(i%4-1.5)*.84, z = map.spawn[1] + Math.floor(i/4)*.85
  return {x,y:heightAt(map,x,z,.32),z,vy:0,yaw:0,pitch:.036,a:Math.PI,prop:null,n:0,wall:null,crouch:false}
}

// The walking box clears the collision hull. Contact uses the actual surface measured in Blender.
function wallProbe(o,{nx,nz},along,{rx,rz}) {
  return nx?{x:o.x+nx*(o.w/2+rx+.02),z:along}:{x:along,z:o.z+nz*(o.d/2+rz+.02)}
}
function onWall(map,wall,along,y,limit,shape) {
  const {index,nx,nz}=wall,o=map.items[index]
  const grid=o.faces?.[nx+2*nz]
  if(!grid) return
  const u=(along-(nx?o.z0:o.x0))/(nx?o.d:o.w)
  if(u<0 || u>=1) return
  const {rx,rz,h}=shape
  const {x,z}=wallProbe(o,wall,along,shape)
  if(Math.abs(x)>edge-rx || Math.abs(z)>edge-rz) return
  const bottom=Math.max(o.y,heightAt(map,x,z,rx,rz))
  const top=Math.min(o.top,ceilingAt(map,x,z,rx,rz))-h
  if(bottom>limit || top<bottom-.01 || y>top+.63) return
  y=clamp(y,bottom,Math.max(bottom,top))
  const {cols,rows,depth}=grid
  const samples=[]
  const stride=Math.max(1,Math.round((nx?rz:rx)*.53*cols/(nx?o.d:o.w)))
  for(const height of [.13,.29,.45,.6,.74,.88]) {
    const row=clamp(Math.floor((y+height*h-o.y)*rows/o.h),0,rows-1)
    for(const offset of [-stride,0,stride]) {
      const col=Math.floor(u*cols)+offset
      if(col<0 || col>=cols) continue
      const d=depth[row*cols+col]
      if(d!==-100) samples.push(d)
    }
  }
  if(samples.length<5) return
  // Isolated knobs don't move the whole body out in front of the surface.
  samples.sort((a,b)=>a-b)
  const contact=samples[Math.floor(samples.length*.83)]*.01
  const inset=(nx?rx:rz)+.027-wallDepth(shape,wall)-contact
  return {x:x-nx*inset,y,z:z-nz*inset,wall}
}

function facing(map,prop,wall) {
  const angle=Math.atan2(wall.nx,wall.nz)
  return prop==null?angle:map.props[prop].facing==null?0:angle-map.props[prop].facing
}

export function attach(p,map,jumping=false) {
  let best=Infinity,spot
  const item=map.props[p.prop]
  for(const [index,o] of map.items.entries()) {
    if(!o.faces || o.top<p.y+.35 || o.y>p.y+1.6) continue
    const dx=p.x-clamp(p.x,o.x0,o.x1), dz=p.z-clamp(p.z,o.z0,o.z1)
    if((dx && dz) || (!dx && !dz)) continue
    const nx=Math.sign(dx), nz=Math.sign(dz)
    const wall={index,nx,nz}
    const a=item && item.facing==null?p.a:facing(map,p.prop,wall)
    const shape=sizeOf(map,{prop:p.prop,a})
    const d=Math.hypot(dx,dz)-(nx?shape.rx:shape.rz)
    const toward=nx*Math.sin(p.yaw)+nz*Math.cos(p.yaw)
    if(jumping && (toward<.67 || d>.31)) continue
    const score=d-.46*toward
    if(d>.85 || score>best) continue
    const along=nx?p.z:p.x
    const {x,z}=wallProbe(o,wall,along,shape)
    const ground=heightAt(map,x,z,shape.rx,shape.rz)
    let target=onWall(map,wall,along,Math.max(p.y,ground+.61),p.y+.26,shape)
    if(!target) continue
    if(!item || item.facing!=null) for(const [u,v,w,b,c] of map.pictures) {
      if(nx!==b || nz!==c || Math.hypot(x-u,z-w)>1.44 || v>p.y+3.12 || v<p.y+.38) continue
      if(Math.abs(nx*(u-o.x)+nz*(w-o.z)-(nx?o.w:o.d)/2)>.32) continue
      const center=nx?w:u
      if(!visible(map,{x,y:p.y+.92,z},{...wallProbe(o,wall,center,shape),y:v})) continue
      const aligned=onWall(map,wall,center,v-shape.h/2,ground+.26,shape)
      if(aligned) { target=aligned; break }
    }
    best=score
    spot={...target,a}
  }
  if(!spot) return false
  Object.assign(p,spot,{vy:0,crouch:false})
  return true
}

export function canCopy(map,p,item) {
  const eye={x:p.x,y:p.y+eyeHeight(p,map),z:p.z}
  const target={x:item.x,y:item.y+item.h*.5,z:item.z}
  if(Math.hypot(eye.x-target.x,eye.y-target.y,eye.z-target.z)>copyRange) return false
  // A shelf, seat or case may own the very mesh that was selected.
  const support=p.wall && (target.x-p.x)*p.wall.nx+(target.z-p.z)*p.wall.nz>0 ? map.items[p.wall.index] : null
  return obstruction(map,eye,target,0,support,item)+.08>=Math.hypot(eye.x-target.x,eye.y-target.y,eye.z-target.z)
}

// Copy, rotate and return to normal use the same fit check on both peers.
export function setProp(p,map,prop,a=0) {
  if(prop!==null && !map.props[prop]) return false
  if(prop==null) a=p.yaw+Math.PI
  const shape=sizeOf(map,{prop,a})
  const {rx,rz,h}=shape
  if(p.wall) {
    const along=p.wall.nx?p.z:p.x
    const spot=onWall(map,p.wall,along,Math.min(p.y,map.items[p.wall.index].top-h),p.y+.26,shape)
    if(!spot) return false
    Object.assign(p,spot,{a,prop,crouch:false})
    return true
  }
  // Give a wider item a little clearance beside a chair or wall, never across a divider.
  for(const r of [0,.28,.58,.91]) for(let i=0;i<(r?8:1);i++) {
    const x=p.x+Math.cos(i*Math.PI/4)*r,z=p.z+Math.sin(i*Math.PI/4)*r
    if(Math.abs(x)>edge-rx || Math.abs(z)>edge-rz) continue
    const y=heightAt(map,x,z,rx,rz)
    if(y>p.y+.26 || Math.max(p.y,y)+h+.01>ceilingAt(map,x,z,rx,rz)) continue
    if(r && !visible(map,{x:p.x,y:p.y+.23,z:p.z},{x,y:p.y+.23,z})) continue
    Object.assign(p,{x,z,y:Math.max(p.y,y),vy:y<p.y?-.01:0,a,prop,crouch:false})
    return true
  }
  return false
}
export function copyProp(p,map,id) {
  const item=map.props[id]
  if(!item || !canCopy(map,p,item)) return false
  return setProp(p,map,id,p.wall?facing(map,id,p.wall):0)
}

export function hitsProp(map,body,point) {
  const item=map.props[body.prop]
  if(!item) return false
  const c=Math.cos(body.a),s=Math.sin(body.a)
  const x=point.x-body.x,z=point.z-body.z
  return Math.abs(x*c-z*s)<=item.w*.5+.045 && Math.abs(z*c+x*s)<=item.d*.5+.045 &&
    point.y>=body.y-.045 && point.y<=body.y+item.h+.045
}

// One fixed movement step, shared by local prediction, bots and the authoritative server.
export function move(p,input,map,dt=step) {
  const shape=sizeOf(map,p),{rx,rz,h}=shape
  const forward = input.f, side = input.s
  const mag = Math.hypot(forward,side)
  p.n=input.n
  p.yaw=input.yaw
  p.pitch=input.pitch
  p.crouch=p.prop==null && !p.wall && !!input.crouch
  if(!p.wall && (input.attach || input.grab) && attach(p,map,!input.attach)) return
  if(p.wall) {
    const {index,nx,nz}=p.wall
    const along=nx?p.z:p.x
    if(input.attach) {
      Object.assign(p,wallProbe(map.items[index],p.wall,along,shape))
      p.wall=null
    } else {
      const next=along+(nz-nx)*side*2.35*dt
      const y=p.y+forward*2.35*dt
      if(side || forward) Object.assign(p,onWall(map,p.wall,next,y,p.y+.03,shape) || onWall(map,p.wall,along,y,p.y+.03,shape))
      return
    }
  }
  const speed = (p.crouch ? 2.65 : input.run ? 7.35 : 5.1)*dt/Math.max(1,mag)
  const sin = Math.sin(input.yaw), cos = Math.cos(input.yaw)
  const dx = (side*cos - forward*sin)*speed, dz = (-forward*cos - side*sin)*speed
  if (mag > .03 && p.prop==null) p.a = Math.atan2(dx,dz)
  let floor = heightAt(map,p.x,p.z,rx,rz)
  if (p.y <= floor+.001 && p.vy <= 0) p.vy = input.jump ? 8.95 : 0
  p.vy -= 21*dt
  const x = clamp(p.x+dx,-edge+rx,edge-rx), z = clamp(p.z+dz,-edge+rz,edge-rz)
  const clear=(x,z)=>{
    const next=heightAt(map,x,z,rx,rz)
    return next<=p.y+.26 && ceilingAt(map,x,z,rx,rz)>=Math.max(p.y,next)+h+.01
  }
  if (clear(x,p.z)) p.x=x
  if (clear(p.x,z)) p.z=z
  floor = heightAt(map,p.x,p.z,rx,rz)
  p.y += p.vy*dt
  const cap=ceilingAt(map,p.x,p.z,rx,rz)-h-.01
  if(p.y>cap) { p.y=cap; p.vy=Math.min(p.vy,0) }
  if (p.y<=floor) { p.y = floor; p.vy=0 }
}

// Distance along a segment to the first solid. Used for cameras and tag visibility.
export function obstruction(map,from,to,margin=0,ignore=null,source=null) {
  const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z
  const total=Math.hypot(dx,dy,dz)
  let first = 1
  for(const o of map.obstacles) {
    if(o===ignore || source && o.type!=='wall' && inside(o,to.x,to.z,.08) && to.y>=o.y && to.y<=o.top+.05) continue
    const x0=(o.x0-margin-from.x)/(dx||1e-10), x1=(o.x1+margin-from.x)/(dx||1e-10)
    const y0=(o.y-margin-from.y)/(dy||1e-10), y1=(o.top+margin-from.y)/(dy||1e-10)
    const z0=(o.z0-margin-from.z)/(dz||1e-10), z1=(o.z1+margin-from.z)/(dz||1e-10)
    const start=Math.max(Math.min(x0,x1),Math.min(y0,y1),Math.min(z0,z1))
    const end=Math.min(Math.max(x0,x1),Math.max(y0,y1),Math.max(z0,z1))
    if (start>=0 && start<first && start<=end) first=start
  }
  return first*total
}

export function visible(map,eye,point,wall) {
  const support=wall && (eye.x-point.x)*wall.nx+(eye.z-point.z)*wall.nz>0 ? map.items[wall.index] : null
  return obstruction(map,eye,point,0,support)+.045>=Math.hypot(point.x-eye.x,point.y-eye.y,point.z-eye.z)
}
