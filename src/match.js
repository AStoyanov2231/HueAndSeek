import { levels, mapFor } from './levels.js'
import { botSpot, contrast, search } from './bots.js'
import { colors, defaultRules, modes, limits, poses, maxPlayers, distance, move, spawnAt, step, cooldown, pingDelay, chirpDelay, heights, visible, eyeHeight } from './rules.js'

const botNames = ['Kiwi','Pico','Ziggy','Coco','Guava','Fizz','Bean','Pebble','Zuzu','Sprout','Mochi','Pip']
const opposite = team => team==='hide' ? 'seek' : 'hide'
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
      if(this.phase==='paint' && this.players.every(q=>q.ready || q.role==='seek')) return this.freeze(now)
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
    return (this.phase==='paint' && !p.ready) || (this.phase==='seek' && this.hunting(p))
  }
  canSee(viewer,q) {
    if(this.phase!=='paint') return true
    if(q===viewer) return true
    return q.role===viewer.role && (q.role==='seek' || !['echo','switch'].includes(this.rules.mode))
  }
  sync(withSkins=false,only=null) {
    for(const v of (only ? [only] : this.players)) {
      if(!v.send) continue
      const show=['seek','results'].includes(this.phase), preview=this.phase==='preview'
      const players=this.players.map(p=>{
        const {id,name,tint,team,bot,points,role,roundPoints,ready,found,chirped,tags}=p
        return {id,name,tint,team,bot,points,role,roundPoints,ready,found,chirped,tags,online:!!p.send || bot,
          body:show ? p.body : preview && p.body ? {pose:p.body.pose, color:p.body.color,painted:p.body.painted} : undefined,
          pos:this.canSee(v,p) && !preview ? p.pos : undefined}
      })
      v.send({type:'state',code:this.code,me:v.id,host:this.host,phase:this.phase,rules:this.rules,practice:this.practice,
        round:this.round,total:this.total,stage:this.stage,ends:this.ends,now:Date.now(),players,
        cup:this.cup,winner:this.winner,shotAt:v.shotAt,pingAt:v.pingAt,chirpAt:v.chirpAt})
      if(withSkins) {
        for(const p of this.players) if(p.skin && this.canSee(v,p)) v.send({type:'skin',id:p.id,data:p.skin,finish:p.finish})
      }
    }
  }
  lobby() {
    this.phase='lobby'
    this.round=0
    this.ends=this.winner=this.cup=undefined
    for(const p of this.players) {
      p.points=0
      p.role=p.pos=p.ready=p.found=p.body=p.skin=p.roundPoints=p.ai=undefined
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
    const {mode,rotate,map,paint}=this.rules
    const offset=mode==='cup' ? Math.floor(this.round/2) : this.round
    this.stage=(map+(rotate ? offset : 0))%levels.length
    this.map=mapFor(this.stage)
    this.phase='paint'
    this.round++
    this.ends=now+paint*1000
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
      p.body=p.skin=p.finish=undefined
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
      const {x,z,a,pose,color,wall}=p.pos
      // Settle airborne players on the ledge below them.
      const ground={...p.pos,vy:0}
      for(let i=0;i<2/step && (i===0 || ground.vy);i++) move(ground,{s:0,f:0,yaw:0,pitch:0,n:0},this.map)
      p.body={x,y:ground.y,z,a,pose:p.pos.crouch?4:pose,color,wall,painted:!!p.skin}
      p.contrast=p.bot ? .52 : contrast(this.map,p.body,p.skin)
      p.ready=true
    }
    if(this.rules.mode==='memory') {
      this.phase='preview'
      this.ends=now+Math.max(8000,this.hidden().length*1400)
      this.sync(true)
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
    this.sync(true)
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
    if(t==='move' && this.moving(p)) {
      if(![m.s,m.f,m.yaw,m.pitch,m.n].every(Number.isFinite) || Math.abs(m.s)>1 || Math.abs(m.f)>1 ||
          Math.abs(m.yaw)>1000 || Math.abs(m.pitch)>1.6 || !Number.isSafeInteger(m.n) || m.n<=p.pos.n) return
      p.budget=Math.min(.2/step,p.budget+(now-p.lastInput)/(1000*step))
      p.lastInput=now
      if(this.phase!=='paint' || p.role!=='hide') m.attach=m.grab=false
      if(p.budget>=.99) { p.budget-=1; move(p.pos,m,this.map) }
      else p.pos.n=m.n
      return
    }
    if(this.phase==='paint' && p.role==='hide') {
      if(t==='ready') {
        p.ready=!!m.ready
        if(this.players.every(q=>q.ready || q.role==='seek')) return this.freeze(now)
        this.sync()
      }
      if(p.ready) return
      if(t==='pose' && integer(m.pose,poses.length) && Number.isFinite(m.angle)) {
        p.pos.pose=m.pose
        p.pos.crouch=!!m.crouch
        p.pos.a=m.angle%(2*Math.PI)
      }
      if(t==='skin' && typeof m.data==='string' && m.data.length===51164
          && /^[A-Za-z0-9+/]+$/.test(m.data)) {
        p.skin=m.data
        if(Array.isArray(m.finish) && m.finish.length===2 && m.finish.every(v=>Number.isFinite(v) && v>=0 && v<=1)) p.finish=m.finish
        for(const ally of this.players) if(ally!==p && this.canSee(ally,p)) ally.send?.({type:'skin',id:p.id,data:p.skin,finish:p.finish})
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
      if(b && [m.x,m.y,m.z].every(Number.isFinite) && distance(m,b)<1.32 && m.y>b.y-.18 &&
        m.y<b.y+heights[b.pose]+.3 && visible(this.map,eye,m)) return this.capture(p,q,now)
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
      if(this.phase==='paint') this.freeze(now)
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
