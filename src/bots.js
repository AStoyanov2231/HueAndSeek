import { clamp, diffAngle, distance, heightAt, ceilingAt, move, visible, eyeHeight, pingDelay } from './rules.js'
import { edge } from './levels.js'

const limit=edge-1
const randomPoint=()=>Math.random()*2*limit-limit

// A duplicate belongs beside matching furniture. Leave the originals in place.
export function botSpot(map,others) {
  map.botProps??=map.props.filter(o=>o.facing==null && o.h>=.44 && o.h<=1.95 && Math.max(o.w,o.d)<1.9)
  let spot,best=-Infinity
  for(let i=0;i<120;i++) {
    const item=map.botProps[Math.floor(Math.random()*map.botProps.length)]
    const a=2*Math.PI*Math.random(),r=.95+Math.random()*3.2
    const x=item.x+Math.sin(a)*r,z=item.z+Math.cos(a)*r
    if(Math.max(Math.abs(x),Math.abs(z))>limit) continue
    const y=heightAt(map,x,z,item.w/2+.03,item.d/2+.03)
    if(y>1.3 || heightAt(map,x,z)!==y || y+item.h+.02>ceilingAt(map,x,z,item.w/2,item.d/2)) continue
    const p={x,y,z,prop:item.id,a:0}
    const score=Math.min(...others.map(o=>distance(p,o)),7)+Math.random()*2-r*.44+Number(y===0)
    if(score>best) { best=score; spot=p }
  }
  return spot??{x:0,y:0,z:7,prop:map.botProps[0].id,a:0}
}

// Half-metre cells catch the thin partitions between suites and both edges of an open door.
function route(map,start,goal) {
  const size=limit*4+1, idx=(x,z)=>Math.round((x+limit)*2)+Math.round((z+limit)*2)*size
  const x=i=>i%size/2-limit,z=i=>Math.floor(i/size)/2-limit
  const grid=map.grid??=Array.from({length:size*size},(_,i)=>{
    const y=heightAt(map,x(i),z(i),.33)
    return y+1.65<=ceilingAt(map,x(i),z(i),.22)?y:Infinity
  })
  const s=idx(clamp(start.x,-limit,limit),clamp(start.z,-limit,limit))
  const q=[s],prev=new Int16Array(grid.length).fill(-1)
  prev[s]=s
  let dest=s,best=Infinity
  for(let head=0;head<q.length;head++) {
    const i=q[head]
    const d=(x(i)-goal.x)**2+(z(i)-goal.z)**2
    if(d<best) { best=d; dest=i }
    if(best<.14) break
    for(const n of [i-1,i+1,i+size,i-size]) {
      if(prev[n]!==-1 || Math.abs(n%size-i%size)>1 || grid[n]>(i===s?start.y:grid[i])+1.7) continue
      prev[n]=i
      q.push(n)
    }
  }
  const path=[]
  for(let i=dest;i!==s;i=prev[i]) path.unshift({x:x(i),z:z(i),y:grid[i]})
  return path
}

export function search(room,bot,targets,now) {
  const {pos:p,ai}=bot
  const eye={x:p.x,y:p.y+eyeHeight(p),z:p.z}
  const near=targets.filter(t=>t!==bot).sort((a,b)=>distance(a.body,p)-distance(b.body,p))
  if(!ai.path?.length || now>ai.next) {
    // Let clues steer the next search towards a general area.
    const goal={x:randomPoint(),z:randomPoint()}
    if(near.length && now>=bot.pingAt) {
      bot.pingAt=now+pingDelay
      goal.x=near[0].body.x+Math.random()*7-3.5
      goal.z=near[0].body.z+Math.random()*7-3.5
    }
    ai.path=route(room.map,p,goal)
    ai.next=now+4800
  }
  const dest=ai.path[0] || p
  let yaw=Math.atan2(p.x-dest.x,p.z-dest.z)
  const glimpse=near.find(t=>{
    const b=t.body, d=distance(p,b)
    if(d>11 || (d>1.3 && Math.abs(diffAngle(Math.atan2(p.x-b.x,p.z-b.z),p.yaw))>1.1)) return false
    return visible(room.map,eye,{x:b.x,y:b.y+room.map.props[b.prop].h*.55,z:b.z},b.wall)
  })
  if(glimpse && now-room.began>4000) {
    if(ai.focus!==glimpse.id) { ai.focus=glimpse.id; ai.notice=0 }
    const d=distance(p,glimpse.body)
    const item=room.map.props[glimpse.body.prop]
    const f=clamp(.24+item.h*.37+distance(glimpse.body,item)*.026,.26,1)
    const hint=glimpse.chirpAt>now+7000 ? 1 : 0
    const close=Math.max(0,1.85-d)*.37
    ai.notice+=(.07+f*f*1.52+hint+close)*3.44/(d+2.12)/20
    if(ai.notice>.52) yaw=Math.atan2(p.x-glimpse.body.x,p.z-glimpse.body.z)
    if(ai.notice>1.1 && now>=bot.shotAt) {
      room.capture(bot,glimpse,now)
      ai.notice=0
      return
    }
  } else ai.notice=Math.max(0,(ai.notice||0)-.025)
  const turn=diffAngle(yaw,p.yaw)
  const before=distance(p,dest)
  move(p,{ f:Math.abs(turn)>.7 ? 0 : .82, s:0,yaw:p.yaw+clamp(turn,-.23,.23),pitch:-.14,jump:dest.y>p.y+.26 || ai.stuck>8,n:p.n+1 },room.map,.05)
  if(distance(p,dest)<.20) ai.path.shift()
  ai.stuck=before-distance(p,dest)<.01 && Math.abs(turn)<.7 ? (ai.stuck||0)+1 : 0
  if(ai.stuck>17) ai.path=[]
}
