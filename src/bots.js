import { clamp, diffAngle, distance, heightAt, heights, move, visible, eyeHeight, pingDelay } from './rules.js'
import { edge } from './levels.js'

const limit=edge-1
const randomPoint=()=>Math.random()*2*limit-limit

function backdrop(map,p) {
  let nearest=.93, color=map.theme.floor
  for (const o of map.items) {
    const d = Math.hypot(p.x-clamp(p.x,o.x0,o.x1), p.z-clamp(p.z,o.z0,o.z1),p.y-clamp(p.y,o.y,o.top))
    if (d>=nearest) continue
    nearest=d
    color=o.color
  }
  return color
}

// Prefer a prop or a ledge over featureless open ground, leaving space between decoys.
export function botSpot(map,others) {
  let spot, best = -Infinity
  for(let i=0;i<80;i++) {
    const x=randomPoint(),z=randomPoint()
    const y=heightAt(map,x,z,.35)
    if(y>1.8 || heightAt(map,x,z,0)!==y) continue
    const p={x,y,z,pose:Math.floor(Math.random()*5),a:Math.random()*6.28}
    const score=Math.min(...others.map(o=>distance(p,o)),7) + Math.random()*4 + (y>0 || heightAt(map,x,z,1)>0 ? 3 : 0)
    if(score>best) { best=score; spot=p }
  }
  spot ??= {x:0,y:0,z:7,pose:1,a:0}
  const color=backdrop(map,spot)
  return {...spot, color}
}

// An approximate contrast score for deciding when an AI spotter notices a disguise.
export function contrast(map,body,skin) {
  if(!skin) return 1
  const pixels=atob(skin), rgb=backdrop(map,body).match(/\w\w/g).map(hex=>parseInt(hex,16))
  let total=0, count=0
  for(let i=0;i+2<pixels.length;i+=159) {
    total+=Math.hypot(...rgb.map((v,c)=>pixels.charCodeAt(i+c)-v))
    count++
  }
  return clamp(total/Math.max(1,count)/180, .18,1)
}

// Walkable one-unit grid. The short search runs only when a bot needs a fresh route.
function route(map,start,goal) {
  const size=limit*2+1, idx=(x,z)=>Math.round(x)+limit+(Math.round(z)+limit)*size
  const cell=i=>({x:i%size-limit,z:Math.floor(i/size)-limit})
  map.grid ??= Array.from({length:size*size},(_,i)=>heightAt(map,cell(i).x,cell(i).z,.33))
  const grid=map.grid
  const s=idx(clamp(start.x,-limit,limit),clamp(start.z,-limit,limit))
  const q=[s], prev=new Map([[s,null]])
  let dest=s
  for(let head=0;head<q.length;head++) {
    const i=q[head]
    if(distance(cell(i),goal)<distance(cell(dest),goal)) dest=i
    if(distance(cell(dest),goal)<.7) break
    for(const n of [i-1,i+1,i+size,i-size]) {
      if(prev.has(n) || grid[n]===undefined || Math.abs(n%size-i%size)>1 || grid[n]>grid[i]+1.7) continue
      prev.set(n,i)
      q.push(n)
    }
  }
  const path=[]
  for(let i=dest;i!==s;i=prev.get(i)) path.unshift({...cell(i),y:grid[i]})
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
    return visible(room.map,eye,{x:b.x,y:b.y+heights[b.pose]*.65,z:b.z})
  })
  if(glimpse && now-room.began>4000) {
    if(ai.focus!==glimpse.id) { ai.focus=glimpse.id; ai.notice=0 }
    const d=distance(p,glimpse.body)
    const f=glimpse.contrast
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
  if(distance(p,dest)<.32) ai.path.shift()
  ai.stuck=before-distance(p,dest)<.01 && Math.abs(turn)<.7 ? (ai.stuck||0)+1 : 0
  if(ai.stuck>17) ai.path=[]
}
