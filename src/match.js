import { levels, mapFor } from './levels.js'
import { botSpot, search } from './bots.js'
import { colors, defaultRules, modes, limits, canRelocate, copyProp, setProp, hitsProp, maxPlayers, distance, move, spawnAt, step, cooldown, pingDelay, chirpDelay, visible, eyeHeight } from './rules.js'

const botNames = ['Kiwi','Pico','Ziggy','Coco','Guava','Fizz','Bean','Pebble','Zuzu','Sprout','Mochi','Pip']
const opposite = team => team==='hide' ? 'seek' : 'hide'
const disguise = ({x,y,z,prop,a,wall}) => ({x,y,z,prop,a,wall})
// Record actual simulation steps. A small prop can cross its own width between broadcasts.
const recentMs=320
function updateDisguise(p,now) {
  p.history.push({time:now,body:p.body})
  if(p.history.length>24) p.history.shift()
  p.body=disguise(p.pos)
}
const integer = (n,length) => Number.isInteger(n) && n>=0 && n<length
const validKey = (key,v) => key==='map' ? integer(v,levels.length) : key==='mode' ? modes.some(m=>m.id===v)
  : key==='rotate' ? typeof v==='boolean' : Object.hasOwn(limits,key) && limits[key].includes(v)
const warn = (p,message) => p.send?.({type:'error',message})

export class Match {
  constructor(code,practice=false) {
    this.code=code
    this.practice=practice
    this.rules={...defaultRules}
    this.players=[]
    this.phase='lobby'
    this.nextId=1
    this.round=0
  }
  add(name,tint,send,team,bot=false) {
    const id=this.nextId++
    const count=this.players.filter(p=>p.team==='seek').length
    const p={id,name,tint,send,bot,points:0,team:team || (count*3>=this.players.length ? 'hide':'seek')}
    this.players.push(p)
    this.host ??= id
    return p
  }
  remove(p,now) {
    this.players=this.players.filter(q=>q!==p)
    this.elect()
    if(this.phase!=='lobby') {
      if(this.players.length<2 || !this.players.some(q=>q.role==='hide') || (this.rules.mode!=='echo' && !this.players.some(q=>q.role==='seek'))) {
        this.lobby()
        this.all({type:'notice',message:'One side left. Back to the room!'})
        return
      }
      if(this.phase==='hide' && this.players.every(q=>q.ready || q.role==='seek')) return this.freeze(now)
      if(this.phase==='seek' && !this.hidden().length) return this.finish(now)
    }
    this.sync()
  }
  elect() {
    if(!this.players.some(p=>p.id===this.host && p.send)) this.host=this.players.find(p=>p.send)?.id
  }
  all(msg) {
    for(const p of this.players) p.send?.(msg)
  }
  hidden() {
    return this.players.filter(p=>p.body && !p.found)
  }
  hunting(p) {
    return p.role==='seek' || this.rules.mode==='echo' || (p.found && this.rules.mode==='switch')
  }
  moving(p) {
    return (this.phase==='hide' && !p.ready) || (this.phase==='seek' && (this.hunting(p) || (!p.ready && canRelocate(this.rules.mode,p))))
  }
  canSee(viewer,q) {
    if(this.phase!=='hide') return true
    if(q===viewer) return true
    return q.role===viewer.role && (q.role==='seek' || !['echo','switch'].includes(this.rules.mode))
  }
  sync() {
    for(const v of this.players) {
      if(!v.send) continue
      const show=['seek','results'].includes(this.phase), preview=this.phase==='preview'
      const players=this.players.map(p=>{
        const {id,name,tint,team,bot,points,role,roundPoints,ready,found,chirped,tags}=p
        return {id,name,tint,team,bot,points,role,roundPoints,ready,found,chirped,tags,online:!!p.send || bot,
          body:show ? p.body : preview && p.body ? {prop:p.body.prop} : undefined,
          pos:this.canSee(v,p) && !preview ? p.pos : undefined}
      })
      v.send({type:'state',code:this.code,me:v.id,host:this.host,phase:this.phase,rules:this.rules,practice:this.practice,
        round:this.round,total:this.total,stage:this.stage,ends:this.ends,now:Date.now(),players,
        cup:this.cup,winner:this.winner,shotAt:v.shotAt,pingAt:v.pingAt,chirpAt:v.chirpAt})
    }
  }
  lobby() {
    this.phase='lobby'
    this.round=0
    this.ends=this.winner=this.cup=undefined
    for(const p of this.players) {
      p.points=0
      p.role=p.pos=p.ready=p.found=p.body=p.roundPoints=p.ai=undefined
    }
    this.sync()
  }
  start(now) {
    if(this.players.some(p=>!p.bot && !p.send)) return 'Waiting for a player to reconnect.'
    if(this.players.length<2) return 'Invite a friend or add a bot.'
    if(this.rules.mode!=='echo' && !['hide','seek'].every(t=>this.players.some(p=>p.team===t))) return 'Both teams need a player.'
    this.round=0
    this.total=this.rules.rounds*(this.rules.mode==='cup' ? 2 : 1)
    this.cup={hide:0,seek:0}
    for(const p of this.players) p.points=0
    this.begin(now)
  }
  begin(now) {
    const {mode,rotate,map,hide}=this.rules
    const offset=mode==='cup' ? Math.floor(this.round/2) : this.round
    this.stage=(map+(rotate ? offset : 0))%levels.length
    this.map=mapFor(this.stage)
    this.phase='hide'
    this.round++
    this.ends=now+hide*1000
    this.winner=undefined
    const spots=[]
    for(const [i,p] of this.players.entries()) {
      p.role=mode==='echo' ? 'hide' : (this.round%2===1 ? p.team : opposite(p.team))
      p.pos=spawnAt(this.map,i)
      p.shotAt=p.chirpAt=p.pingAt=0
      p.budget=3
      p.lastInput=now
      p.tags=p.roundPoints=0
      p.found=p.ready=p.chirped=false
      p.body=undefined
      p.history=[]
      p.ai={}
      if(p.role==='hide' && p.bot) {
        const spot=botSpot(this.map,spots)
        spots.push(spot)
        Object.assign(p.pos,spot)
        p.ready=true
      }
    }
    if(this.players.every(p=>p.role==='seek' || p.bot)) this.freeze(now)
    else this.sync()
  }
  freeze(now) {
    for(const p of this.players) if(p.role==='hide') {
      // If the timer ran out, use a small local prop that fits the player's hiding spot.
      if(p.pos.prop==null) {
        this.map.small??=this.map.props.filter(o=>o.h<1.2 && o.h>.25 && o.w<.62 && o.d<.62 && o.facing==null)
        const nearest=this.map.small.slice().sort((a,b)=>distance(a,p.pos)-distance(b,p.pos))
        if(!nearest.some(o=>setProp(p.pos,this.map,o.id))) Object.assign(p.pos,{prop:nearest[0].id,a:0})
      }
      const ground={...p.pos,vy:0}
      for(let i=0;i<2/step && (i===0 || ground.vy);i++) move(ground,{s:0,f:0,yaw:0,pitch:0,n:0},this.map)
      Object.assign(p.pos,{x:ground.x,y:ground.y,z:ground.z,vy:0})
      p.body=disguise(p.pos)
      p.ready=true
    }
    if(this.rules.mode==='memory') {
      this.phase='preview'
      this.ends=now+Math.max(8000,this.hidden().length*2000)
      this.sync()
    } else this.hunt(now)
  }
  hunt(now) {
    this.phase='seek'
    this.began=now
    this.ends=now+this.rules.seek*1000
    for(const [i,p] of this.players.entries()) if(this.hunting(p)) {
      p.pos=spawnAt(this.map,i)
      p.pingAt=now+Math.min(12000,this.rules.seek*200)
      p.lastInput=now
    }
    this.sync()
  }
  capture(p,t,now) {
    t.found=p.id
    p.tags++
    p.roundPoints+=100
    p.shotAt=now+cooldown*.48
    if(this.rules.mode==='switch') {
      t.pos=spawnAt(this.map,0)
      t.pingAt=now+pingDelay/2
      t.lastInput=now
    }
    this.all({type:'catch',id:p.id,target:t.id})
    if(!this.hidden().length) this.finish(now)
    else this.sync()
  }
  finish(now) {
    this.phase='results'
    const left=this.hidden()
    const {mode}=this.rules
    this.winner=left.length ? 'hide':'seek'
    const hiders=this.players.filter(p=>p.role==='hide')
    const fraction=left.length/Math.max(1,hiders.length)
    this.cup[hiders[0].team]+=Math.round(100*fraction)
    this.cup[opposite(hiders[0].team)]+=Math.round(100*(1-fraction))
    for(const p of this.players) {
      if(left.includes(p)) p.roundPoints+=100+(p.chirped ? 25 : 0)
      if(mode!=='echo' && p.role===this.winner) p.roundPoints+=50
      p.points+=p.roundPoints
    }
    this.ends=this.round<this.total ? now+12000 : 0
    this.sync()
  }
  command(p,m,now) {
    const host=p.id===this.host, t=m.type
    if(t==='leave') return this.remove(p,now)
    if(t==='chat' && typeof m.text==='string') {
      if(now<p.chatAt) return warn(p,'Give others a moment before sending another message.')
      const text=m.text.replace(/[\p{Cc}<>]/gu,'').trim().slice(0,180)
      if(!text) return
      p.chatAt=now+650
      this.all({type:'chat',name:p.name,tint:p.tint,text})
      return
    }
    if(t==='lobby' && host) return this.lobby()
    if(this.phase==='lobby') {
      if(t==='team' && ['hide','seek'].includes(m.team)) {
        const q=host && m.id ? this.players.find(q=>q.id===m.id) : p
        if(q) q.team=m.team
      } else if(!host) return
      else if(t==='set' && typeof m.key==='string' && validKey(m.key,m.value)) this.rules[m.key]=m.value
      else if(t==='adjust' && (m.delta===1 || m.delta===-1)) {
        const k=m.key
        if(k==='map') this.rules.map=(this.rules.map+m.delta+levels.length)%levels.length
        else if(Object.hasOwn(limits,k)) {
          const index=limits[k].indexOf(this.rules[k])
          this.rules[k]=limits[k][index+m.delta]??this.rules[k]
        } else return
      }
      else if(t==='bot' && this.players.length<maxPlayers && ['hide','seek'].includes(m.team)) {
        const name=botNames.find(n=>!this.players.some(q=>q.bot && q.name===n))
        this.add(name,this.nextId%colors.length,null,m.team,true)
      } else if(t==='kick') {
        const q=this.players.find(q=>q.id===m.id && q!==p)
        if(!q) return
        q.send?.({type:'removed'})
        return this.remove(q,now)
      } else if(t==='start') {
        const error=this.start(now)
        if(error) warn(p,error)
        return
      } else return
      return this.sync()
    }
    if(this.phase==='results') {
      if(t==='next' && host && this.round<this.total) this.begin(now)
      if(t==='start' && host && this.round===this.total) {
        const error=this.start(now)
        if(error) warn(p,error)
      }
      return
    }
    const relocating=this.phase==='seek' && canRelocate(this.rules.mode,p)
    if(t==='move' && this.moving(p)) {
      if(![m.s,m.f,m.yaw,m.pitch,m.n].every(Number.isFinite) || Math.abs(m.s)>1 || Math.abs(m.f)>1 ||
          Math.abs(m.yaw)>1000 || Math.abs(m.pitch)>1.6 || !Number.isSafeInteger(m.n) || m.n<=p.pos.n) return
      p.budget=Math.min(.2/step,p.budget+(now-p.lastInput)/(1000*step))
      p.lastInput=now
      if(!relocating && (this.phase!=='hide' || p.role!=='hide')) m.attach=m.grab=false
      if(p.budget>=.99) {
        p.budget-=1
        move(p.pos,m,this.map)
        if(relocating) updateDisguise(p,now)
      }
      else p.pos.n=m.n
      return
    }
    if((this.phase==='hide' && p.role==='hide') || (relocating && t!=='chirp')) {
      if(t==='ready') {
        if(typeof m.ready!=='boolean' || p.ready===m.ready) return
        if(m.ready && p.pos.vy) return warn(p,'Land before locking in.')
        p.ready=m.ready
        if(!relocating && this.players.every(q=>q.ready || q.role==='seek')) return this.freeze(now)
        return this.sync()
      }
      if(p.ready) return
      if(t==='copy' || t==='turn' || (t==='reset' && !relocating)) {
        if(p.pos.vy) return warn(p,'Land before changing your disguise.')
        if(t==='copy') {
          if(!integer(m.prop,this.map.props.length)) return
          if(!copyProp(p.pos,this.map,m.prop)) return warn(p,'Move closer or give this prop more space.')
        } else if(t==='turn') {
          if(p.pos.prop==null || ![-1,1].includes(m.dir)) return
          const a=(p.pos.a+m.dir*Math.PI/12)%(2*Math.PI)
          if(!setProp(p.pos,this.map,p.pos.prop,a)) return warn(p,'No space to turn here.')
        } else if(!setProp(p.pos,this.map,null)) return warn(p,'Move into the open to reset.')
        if(relocating) updateDisguise(p,now)
        p.send?.({type:'form',pos:p.pos})
      }
      return
    }
    if(this.phase!=='seek') return
    if(!this.hunting(p)) {
      if(t==='chirp' && !p.found && now>=p.chirpAt) {
        p.chirpAt=now+chirpDelay
        p.chirped=true
        this.all({type:'chirp',id:p.id})
      }
      return
    }
    const hidden=this.hidden().filter(q=>p!==q)
    const s=p.pos
    if(t==='ping' && now>=p.pingAt && hidden.length) {
      const b=hidden.sort((a,b)=>distance(a.body,s)-distance(b.body,s))[0].body
      p.pingAt=now+pingDelay
      p.send({type:'ping',yaw:Math.atan2(s.x-b.x,s.z-b.z)+(Math.random()-.5)*.54,near:distance(s,b)<6})
    }
    if(t==='snap' && now>=p.shotAt) {
      const q=hidden.find(q=>q.id===m.id), b=q?.body
      const eye={x:s.x,y:s.y+eyeHeight(s),z:s.z}
      if(b && [m.x,m.y,m.z].every(Number.isFinite)) {
        const hit=body=>hitsProp(this.map,body,m) && visible(this.map,eye,m,body.wall)
        // Allow clicks on recent positions still displayed after network and interpolation delay.
        if(hit(b) || q.history.some(o=>now-o.time<=recentMs && hit(o.body))) return this.capture(p,q,now)
      }
      p.shotAt=now+cooldown
      p.send({type:'miss'})
    }
  }
  tick(now) {
    if(this.phase==='lobby') return
    if(this.phase==='results') {
      if(this.ends && now>=this.ends) this.begin(now)
      return
    }
    if(now>=this.ends) {
      if(this.phase==='hide') this.freeze(now)
      else if(this.phase==='preview') this.hunt(now)
      else this.finish(now)
      return
    }
    if(this.phase==='preview') return
    if(this.phase==='seek') {
      for(const p of this.players) {
        if(p.bot && this.hunting(p)) search(this,p,this.hidden(),now)
        if(this.phase!=='seek') return
      }
    }
    for(const v of this.players) if(v.send) {
      const list=this.players.filter(p=>this.canSee(v,p) && this.moving(p)).map(p=>[p.id,p.pos])
      if(list.length) v.send({type:'frame',list})
    }
  }
}
