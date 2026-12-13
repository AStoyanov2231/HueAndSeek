import * as T from 'three'
import { Actor } from './actor.js'
import { makeBrush } from './brush.js'
import { connectMixer,paintOptions } from './palette.js'
import { makeInterior, disposeTree, shadowMaterial } from './interior.js'
import { edge, mapFor } from './levels.js'
import { move, heightAt, ceilingAt, eyeHeight, obstruction, heights, visible, step, clamp, diffAngle, poses, cooldown, pingDelay, chirpDelay, timeText } from './rules.js'
import { settings,sound } from './sound.js'
import { $,ui,modal,notify,escape,icon,panelButton } from './ui.js'

const PI=Math.PI
const position=(p,h=0)=>new T.Vector3(p.x,p.y+h,p.z)
const circle=(yaw,pitch)=>new T.Vector3(Math.sin(yaw)*Math.cos(pitch),-Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch))
const hotkey=(key,label)=>'<kbd>'+key+'</kbd>'+label
const compact=(act,symbol,label,key='')=>`<button class="pill" data-act="${act}">${icon(symbol)}${label}${key?'<kbd>'+key+'</kbd>':''}</button>`
const toolbar=(act,symbol,label)=>panelButton(act,symbol,label,'tool')
const touch=matchMedia('(pointer:coarse)').matches
const mod=(n,total)=>(n+total)%total

function rigNode(actor,scene,shadow) {
  const blob=new T.Mesh(new T.PlaneGeometry(1.43,1.27),shadow)
  blob.rotation.x=-PI/2
  scene.add(actor.root,blob)
  return {actor,blob,walk:0}
}
function setRig(node,loc,angle,pose,t,walk=0,air=false) {
  const {root}=node.actor
  root.position.set(loc.x,loc.y,loc.z)
  root.rotation.y=angle
  node.actor.pose(pose,t,walk,air)
  node.blob.position.set(loc.x,loc.y+.025,loc.z)
  node.blob.visible=root.visible && !air && !loc.wall
}

export class Game {
  constructor(send,pause) {
    this.send=send
    this.pause=pause
    this.canvas=$('#scene')
    this.gl=new T.WebGLRenderer({canvas:this.canvas,antialias:true,powerPreference:'high-performance'})
    this.camera=new T.PerspectiveCamera(67,1,.028,130)
    this.camera.rotation.order='YXZ'
    this.ray=new T.Raycaster()
    this.keys=new Set()
    this.stick={s:0,f:0}
    this.actors=new Map()
    this.bodies=new Map()
    this.color='#48b771'
    this.radius=.095
    this.recent=[]
    this.tool='brush'
    this.animated=[]
    this.bindInput()
    this.loop=this.loop.bind(this)
  }
  resize() {
    this.gl.setPixelRatio(settings.quality==='low'?.78:Math.min(devicePixelRatio,settings.quality==='high'?2:1.35))
    this.gl.setSize(innerWidth,innerHeight,false)
    this.camera.aspect=innerWidth/innerHeight
    this.camera.updateProjectionMatrix()
  }
  stop() {
    this.release()
    document.body.classList.remove('indoor','loading')
    this.loading=false
    this.canvas.hidden=true
    this.active=false
    this.state=null
    cancelAnimationFrame(this.raf)
    if(this.stage) {
      disposeTree(this.stage.scene)
      this.stage=null
    }
    this.actors.clear()
    this.bodies.clear()
  }
  release(keepMouse=false) {
    if(this.locked && !keepMouse) {
      this.unlocking=true
      document.exitPointerLock()
    }
    this.keys.clear()
    this.drag=null
    this.sample=null
    this.stick={s:0,f:0}
    this.jump=this.attach=false
    const stick=$('#joystick i')
    if(stick) stick.style.transform=''
  }
  captureMouse() {
    if(touch || !this.active || !this.roaming || this.locked || modal.open || document.activeElement?.matches('input[type=text]')) return
    if(!this.canvas.requestPointerLock) { this.freeLook=true; return }
    this.canvas.requestPointerLock()?.catch(()=>this.mouseHint())
  }
  mouseHint() {
    const hint=$('#lock-hint')
    if(hint) hint.textContent=this.locked?'Esc  Menu  ·  V  Cursor':this.freeLook?'Mouse to look':'Click to look'
    if($('#capture')) $('#capture').hidden=this.locked || this.freeLook
  }
  get now() { return Date.now()+this.state.clockOffset }
  get painting() { return this.view==='paint' }
  get frozen() { return this.view==='watch' }
  get hunting() { return this.view==='seek' || this.view==='warm' }
  get firstPerson() { return this.view==='move' && !this.third && !this.local.wall }
  get roaming() { return ['seek','warm','move'].includes(this.view) }
  get mine() { return this.actors.get(this.me.id)?.actor }
  get locked() { return document.pointerLockElement===this.canvas }
  find(id) { return this.state.players.find(p=>p.id===id) }
  huntingPlayer(p) {
    return p.role==='seek' || (this.state.phase!=='paint' && (this.state.rules.mode==='echo' || (this.state.rules.mode==='switch' && p.found)))
  }
  sync(state,prev) {
    const changed=!this.active || state.phase!==prev?.phase || state.round!==prev?.round
    this.state=state
    this.me=this.find(state.me)
    const {me}=this
    const {phase,players}=state
    const converted=!changed && phase==='seek' && this.huntingPlayer(me) && this.view==='watch'
    if(changed || converted) {
      this.release(phase==='seek' && this.huntingPlayer(me))
      this.local=me.pos && {...me.pos}
      this.previous=this.visual=null
      this.rise=0
      this.pending=[]
      this.yaw=me.pos?.yaw||0
      this.pitch=me.pos?.pitch??-.19
      this.crouch=!!me.pos?.crouch
      this.third=false
      this.view=phase==='preview'?'preview':phase==='paint'?(me.role==='seek'?'warm':me.ready?'locked':'move'):this.huntingPlayer(me)?'seek':'watch'
      this.elapsed=0
      this.safeOrbit=null
      this.ping=null
      this.warning=null
      this.fly=null
      this.follow=null
      this.zoom=1
      this.focus=0
      this.warmScore=0
      this.chirp=null
      this.lastSecond=-1
      this.shotAt=state.shotAt
      this.pingAt=state.pingAt
      this.chirpAt=state.chirpAt
      this.dirty=false
      if(phase==='paint') {
        this.undoStack=[]
        this.redoStack=[]
        this.tool='brush'
      }
      if(phase==='seek') sound('ready')
      if(converted) notify('You’re a seeker now. Find the others!')
    }
    if(!this.active) {
      this.canvas.hidden=false
      this.active=true
      this.resize()
      this.last=performance.now()
      this.raf=requestAnimationFrame(this.loop)
    }
    if(!this.stage || this.map!==mapFor(state.stage)) {
      if(this.stage) disposeTree(this.stage.scene)
      this.map=mapFor(state.stage)
      const stage=this.stage=makeInterior(this.map)
      document.body.classList.add('indoor')
      this.loading=!!stage.ready
      document.body.dataset.map=this.map.theme.name
      document.body.style.setProperty('--stage-preview','url("'+this.map.theme.id+'.webp")')
      document.body.classList.toggle('loading',this.loading)
      stage.ready?.then(()=>{
        if(this.stage!==stage) return disposeTree(stage.scene)
        document.body.classList.remove('loading')
        this.loading=false
      }).catch(e=>{
        if(this.stage!==stage) return
        console.error(e)
        document.body.classList.remove('loading')
        this.pause()
        notify('Level failed to load. Reload the page to retry.',5000)
      })
      this.actors.clear()
      this.bodies.clear()
      this.animated=[]
      this.warm=null
      this.studio=null
      this.shadow=shadowMaterial(.3)
    }
    if(changed) {
      this.clearRigs(this.actors)
      this.clearRigs(this.bodies)
      if(this.warm) { disposeTree(this.warm); this.warm.removeFromParent(); this.warm=null }
      if(this.studio) { disposeTree(this.studio); this.studio.removeFromParent(); this.studio=null }
      if(this.view==='warm') this.warmUp()
      if(this.view==='preview') this.showDisguises()
    }
    const scene=this.stage.scene
    for(const p of players) {
      if((phase==='paint' && p.pos) || (phase==='seek' && this.huntingPlayer(p))) {
        if(!this.actors.has(p.id)) {
          const g=new Actor(this.huntingPlayer(p)?p.tint:null)
          if(p.pos.color) g.fill(p.pos.color,true)
          const node=rigNode(g,scene,this.shadow)
          this.actors.set(p.id,node)
          node.loc={...p.pos}
        }
        const actor=this.actors.get(p.id)
        actor.target={...p.pos}
      }
      if(p.body && !this.bodies.has(p.id)) {
        const g=new Actor(null)
        g.root.userData.id=p.id
        if(p.body.color) g.fill(p.body.color,true)
        const node=rigNode(g,scene,this.shadow)
        // A slow connection must never flash an unpainted silhouette to seekers.
        node.waiting=p.body.painted
        if(node.waiting) g.root.visible=node.blob.visible=false
        this.bodies.set(p.id,node)
        if(phase==='seek' || phase==='results') setRig(node,p.body,p.body.a,p.body.pose,0)
      }
    }
    for(const nodes of [this.actors,this.bodies]) {
      for(const [id,node] of nodes) if(!this.find(id)) this.removeRig(nodes,id,node)
    }
    if(phase==='paint' && me.role==='hide' && me.ready && this.view!=='locked') {
      this.view='locked'
      this.placeCamera(this.local)
      this.release()
    }
    if(this.view==='locked' && !me.ready) { this.view='move'; this.captureMouse() }
    if(changed && this.frozen) this.placeCamera(me.body)
    if(changed && this.local?.wall) this.placeCamera(this.local)
    this.hud()
    this.updateCamera()
    if((changed || converted) && navigator.userActivation?.isActive) this.captureMouse()
  }
  removeRig(nodes,id,node) {
    node.actor.dispose()
    node.blob.geometry.dispose()
    node.blob.removeFromParent()
    nodes.delete(id)
  }
  clearRigs(nodes) {
    for(const [id,node] of nodes) this.removeRig(nodes,id,node)
  }
  finish(state) {
    if(!this.active) return
    this.release()
    this.state=state
    this.view='results'
    this.focus=0
    this.revealing=false
    this.pitch=-.33
    this.yaw=.35
    this.zoom=1
    this.follow=null
    this.fly=null
    for(const node of this.actors.values()) { node.actor.root.visible=false; node.blob.visible=false }
  }
  reveal(on) {
    this.revealing=on
    $('.showcase')?.remove()
    if(on) {
      ui.insertAdjacentHTML('beforeend',this.showcase())
      this.action('inspect','0')
    }
  }
  showcase() {
    return `<div class="showcase">${panelButton('inspect:-1','ChevronLeft','Previous disguise')}<div><b id="inspect-name"></b><small id="inspect-score"></small></div>${panelButton('inspect:1','ChevronRight','Next disguise')}</div>`
  }
  showDisguises() {
    const studio=this.studio=new T.Group()
    studio.position.y=25
    const backdrop=new T.SphereGeometry(10,55,60)
    const col=[],base=new T.Color('#142035'),lit=new T.Color('#31817e')
    for(let i=0;i<backdrop.attributes.position.count;i++) {
      const y=backdrop.attributes.position.getY(i)
      col.push(...base.clone().lerp(lit,Math.exp(-((y+.76)**2)/8.5)).toArray())
    }
    backdrop.setAttribute('color',new T.Float32BufferAttribute(col,3))
    studio.add(new T.Mesh(backdrop,new T.MeshBasicMaterial({side:T.BackSide,vertexColors:true,fog:false})))
    for(const [h,r,gold] of [[-.36,1.22,false],[-.122,1.228,true],[-.067,1.235,false]]) {
      const shape=new T.CylinderGeometry(r,r*1.012,gold?.031:h<-.2?.451:.136,80)
      const mat=new T.MeshStandardMaterial({color:gold?'#ffcd7a':'#314764',roughness:.36})
      const pedestal=new T.Mesh(shape,mat)
      pedestal.position.y=h
      studio.add(pedestal)
    }
    const shadow=new T.Mesh(new T.PlaneGeometry(1.48,.93),shadowMaterial(.46))
    shadow.rotation.x=-PI/2
    shadow.position.y=.006
    studio.add(shadow)
    this.stage.scene.add(studio)
  }
  warmUp() {
    this.warm=new T.Group()
    const c=new T.MeshStandardMaterial({color:'#ff4180'})
    const y=new T.MeshStandardMaterial({color:'#ffdf4a'})
    const w=new T.MeshStandardMaterial({color:'#fffbed'})
    for(const [i,material] of [c,w,c,y].entries()) {
      const m=new T.Mesh(new T.CylinderGeometry(.56-i*.136,.56-i*.136,.09,36),material)
      m.rotation.x=PI/2
      m.position.z=i*.06
      this.warm.add(m)
    }
    this.warm.position.set(0,1.73,3.8)
    this.stage.scene.add(this.warm)
  }
  event(m) {
    if(!this.active) return
    if(m.type==='frame') {
      for(const [id,loc] of m.list) {
        const node=this.actors.get(id)
        if(!node) continue
        node.target=loc
        if(id===this.me.id && this.local && loc.n<=this.local.n) {
          this.pending=this.pending.filter(cmd=>cmd.n>loc.n)
          const predicted={...loc}
          for(const input of this.pending) move(predicted,input,this.map)
          const {x,y,z,vy,wall,crouch}=predicted
          const latched=!!this.local.wall
          Object.assign(this.local,{x,y,z,vy,wall,crouch})
          if(latched!==!!wall) this.hud()
        }
      }
    }
    if(m.type==='skin') {
      const node=this.state.phase==='paint'?this.actors.get(m.id):this.bodies.get(m.id)
      if(node) {
        node.actor.decode(m.data,m.finish)
        node.waiting=false
      }
    }
    if(m.type==='catch') {
      const who=this.find(m.id),target=this.find(m.target)
      if(!who || !target) return
      const you=m.id===this.me.id
      if(you) this.shotAt=this.now+cooldown*.48
      this.flash(you?'Got it!':target.id===this.me.id?'Spotted!':who.name+' caught '+target.name, 'hit')
      if(target.body) this.burst(target.body)
      sound('found')
    }
    if(m.type==='miss') { this.flash('Try again','miss'); sound('miss') }
    if(m.type==='ping') {
      this.ping={...m,until:this.now+4700}
      this.pingAt=this.now+pingDelay
      sound('ping')
    }
    if(m.type==='chirp') {
      this.chirp={id:m.id,until:this.now+1800}
      sound('chirp')
      if(m.id===this.me.id) notify('Chirp! Escape to earn a 25 point bonus.')
    }
  }
  flash(message,style) {
    this.warning={message,style,until:this.now+1300}
    const label=$('#reaction')
    if(!label) return
    label.textContent=message
    label.className=style
    label.hidden=false
  }
  burst(p) {
    const g=new T.InstancedMesh(new T.BoxGeometry(.091,.165,.049),new T.MeshBasicMaterial(),52)
    const vel=[]
    for(let i=0;i<52;i++) {
      g.setColorAt(i,new T.Color([0x42ebbf,0xffd823,0xff3784,0xaffb51,0xffffff][i%5]))
      vel.push(new T.Vector3(Math.random()*4-2,Math.random()*5+1,Math.random()*4-2))
    }
    g.position.set(p.x,p.y+.5,p.z)
    this.stage.scene.add(g)
    this.animated.push({g,vel,start:performance.now()})
  }
  sparks(time) {
    const dummy=new T.Object3D()
    for(const b of this.animated) {
      const dt=(time-b.start)/1000
      if(dt>1.3) { b.g.removeFromParent(); disposeTree(b.g); continue }
      b.vel.forEach((v,i)=>{
        dummy.position.copy(v).multiplyScalar(dt)
        dummy.position.y-=4.9*dt*dt
        dummy.rotation.set(i+dt*8,dt*4,i+dt*7)
        dummy.scale.setScalar(Math.min(1,(1.3-dt)*3))
        dummy.updateMatrix()
        b.g.setMatrixAt(i,dummy.matrix)
      })
      b.g.instanceMatrix.needsUpdate=true
    }
    this.animated=this.animated.filter(b=>b.g.parent)
  }
  bindInput() {
    window.addEventListener('resize',()=>{ if(this.active) this.resize() })
    window.addEventListener('blur',()=>this.release())
    const canvas=this.canvas
    window.addEventListener('keydown',e=>{
      if(!this.active || modal.open) return
      if(e.target.matches('input[type=text]')) {
        if(e.key==='Escape' || e.key==='Enter') e.target.blur()
        return
      }
      if(e.key==='Escape') {
        e.preventDefault()
        if(this.painting) this.action('paint')
        else if(this.revealing) $('.reveal').click()
        else if(this.view!=='results') this.pause()
        return
      }
      if(e.code==='Space' || e.code.startsWith('Arrow') || this.roaming && e.key==='Control') e.preventDefault()
      this.keys.add(e.code)
      if(e.repeat) return
      if(e.code==='KeyV' && this.roaming) {
        if(this.locked) this.release()
        else this.captureMouse()
        return
      }
      if(e.code==='Enter' && this.state.phase==='paint') this.action('ready')
      if(e.code==='Space') {
        if(this.painting) {
          this.sample={...this.pointer,behind:true}
          this.drag=null
        } else if(this.roaming && !this.local.wall) this.jump=true
      }
      if(e.key==='Shift' && this.view==='move' && this.local.wall) this.attach=true
      if(e.code==='KeyF') {
        if(this.hunting) this.snap(innerWidth/2,innerHeight/2)
        else if(this.frozen) this.action('watch')
        else this.action('paint')
        return
      }
      if(e.code==='KeyQ') this.action('pose')
      if(e.code==='KeyE' && this.view==='move') this.action('attach')
      if(e.code==='KeyB' && this.view==='move') this.action('camera')
      if(e.code==='KeyC' && this.roaming && !this.local.wall) this.action('crouch')
      if(e.code==='KeyR') this.action(this.view==='seek'?'ping':'pose')
      if(e.code==='KeyH' || e.code==='Digit1') this.action('chirp')
      if(e.code==='Digit5' && this.frozen) this.action('fly')
      if(this.painting) {
        const act={KeyZ:e.shiftKey?'redo':'undo',KeyY:'redo',KeyI:'pick',KeyG:'fill',KeyB:'brush',KeyE:'turn',KeyX:'erase'}[e.code]
        if(act) { e.preventDefault(); this.action(act) }
        if(e.code==='BracketLeft' || e.code==='BracketRight') this.size(this.radius*(e.code==='BracketLeft'?.8:1.25))
      }
    })
    window.addEventListener('keyup',e=>{
      this.keys.delete(e.code)
      if(e.code==='Space' && this.painting) this.cursor()
    })
    canvas.addEventListener('contextmenu',e=>e.preventDefault())
    canvas.addEventListener('wheel',e=>{
      if(!this.active || modal.open) return
      e.preventDefault()
      const delta=clamp(e.deltaY*(e.deltaMode===1?32:e.deltaMode===2?120:1),-150,150)
      if(this.painting && !e.altKey && !e.ctrlKey) {
        this.pointer={x:e.clientX,y:e.clientY}
        if(this.tool!=='brush') this.setTool('brush')
        this.size(this.radius*Math.exp(-delta*.0024))
      } else this.changeZoom(-delta*.0015)
    },{passive:false})
    canvas.addEventListener('pointerdown',e=>{
      if(!this.active || modal.open || this.loading || this.drag) return
      const {clientX:x,clientY:y}=e
      const mouse=e.pointerType==='mouse'
      if(this.roaming && mouse) {
        if(!this.locked && !this.freeLook) return this.captureMouse()
        if(this.hunting && e.button===0) this.snap(innerWidth/2,innerHeight/2)
        return
      }
      if(this.painting && (this.tool==='pick' || e.altKey || this.keys.has('Space')) && e.button===0) {
        this.sample={x,y,behind:this.keys.has('Space')}
        return
      }
      let mode='orbit'
      if(this.painting) {
        if(e.button===2) mode=e.altKey?'zoom':'size'
        else if(e.button===0 && this.tool!=='hand') mode='brush'
      }
      if(e.button===1) e.preventDefault()
      canvas.setPointerCapture(e.pointerId)
      this.drag={id:e.pointerId,x,y,dist:0,mode,erase:e.shiftKey}
      if(mode==='brush') {
        const hit=this.intersection(this.mine.root,x,y)
        if(hit) this.stroke(hit.point)
      }
    })
    canvas.addEventListener('pointermove',e=>{
      if(!this.active || modal.open || this.loading) return
      if(this.roaming && (this.locked || (this.freeLook && e.pointerType==='mouse'))) {
        if(!(e.buttons&1)) this.look(e.movementX,e.movementY)
        return
      }
      const {clientX:x,clientY:y}=e
      if(this.painting) {
        this.pointer={x,y}
        if(this.keys.has('Space')) this.sample={x,y,behind:true,quiet:true}
        this.cursor()
      }
      const drag=this.drag
      if(!drag || drag.id!==e.pointerId) return
      const dx=x-drag.x,dy=y-drag.y
      drag.dist+=Math.hypot(dx,dy)
      if(drag.mode==='brush' && this.painting) {
        const n=Math.min(12,Math.ceil(Math.hypot(dx,dy)/Math.min(11,this.radius*240)))
        for(let i=1;i<=n;i++) {
          const hit=this.intersection(this.mine.root,drag.x+dx*i/n,drag.y+dy*i/n)
          if(hit) this.stroke(hit.point)
        }
      } else if(drag.mode==='size') this.size(this.radius*Math.exp(dx*.011))
      else if(drag.mode==='zoom') this.changeZoom(dx*.008)
      else this.look(dx,dy)
      drag.x=x; drag.y=y
    })
    const up=e=>{
      if(!this.drag || this.drag.id!==e.pointerId) return
      if(e.button===0 && e.type==='pointerup' && this.drag.dist<6 && this.hunting) this.snap(e.clientX,e.clientY)
      this.drag=null
    }
    canvas.addEventListener('pointerup',up)
    canvas.addEventListener('pointercancel',up)
    canvas.addEventListener('pointerleave',()=>{ if($('#brush-cursor')) $('#brush-cursor').hidden=true })
    document.addEventListener('pointerlockchange',()=>{
      this.mouseHint()
      if(!this.locked && !this.unlocking && this.active && this.roaming && !modal.open) this.pause()
      this.unlocking=false
    })
    document.addEventListener('pointerlockerror',()=>{
      if(!this.active || !this.roaming) return
      this.freeLook=true
      this.mouseHint()
    })
    ui.addEventListener('input',e=>{
      if(!this.active) return
      if(e.target.id==='custom-color') this.choose(e.target.value)
      if(e.target.id==='radius') this.size(Number(e.target.value))
    })
    ui.addEventListener('pointerdown',e=>{
      const stick=e.target.closest('#joystick')
      if(!stick) return
      stick.setPointerCapture(e.pointerId)
      const rect=stick.getBoundingClientRect()
      const move=e=>{
        const x=e.clientX-rect.x-rect.width*.5,y=e.clientY-rect.y-rect.height*.5
        const norm=Math.max(34,Math.hypot(x,y))
        this.stick.s=x/norm; this.stick.f=-y/norm
        stick.firstElementChild.style.transform='translate('+x*34/norm+'px,'+y*34/norm+'px)'
      }
      move(e)
      stick.onpointermove=move
      stick.onlostpointercapture=()=>{
        stick.onpointermove=null
        this.stick={s:0,f:0}
        stick.firstElementChild.style.transform=''
      }
    })
  }
  look(dx,dy) {
    const k=(touch?.0051:.00285)*settings.sensitivity/(this.hunting || this.firstPerson?this.zoom:1)
    this.yaw=diffAngle(this.yaw-dx*k,0)
    this.pitch=clamp(this.pitch-dy*k,-1.47,1.35)
  }
  movement(dt) {
    this.visual=null
    if(modal.open || this.loading) return
    const down=k=>Number(this.keys.has(k))
    const turn=(down('ArrowRight')-down('ArrowLeft'))*dt*2.35
    this.yaw=diffAngle(this.yaw-turn,0)
    this.pitch=clamp(this.pitch+(down('ArrowUp')-down('ArrowDown'))*dt*1.72,-1.47,1.35)
    const s=clamp(down('KeyD')-down('KeyA')+this.stick.s,-1,1)
    let f=clamp(down('KeyW')-down('KeyS')+this.stick.f,-1,1)
    const run=!!(down('ShiftLeft') || down('ShiftRight') || touch)
    if(this.fly) {
      this.fly.addScaledVector(circle(this.yaw,this.pitch),-f*dt*(run?10:6))
      this.fly.x=clamp(this.fly.x+Math.cos(this.yaw)*s*dt*6,-edge+.2,edge-.2)
      this.fly.z=clamp(this.fly.z-Math.sin(this.yaw)*s*dt*6,-edge+.2,edge-.2)
      this.fly.y=clamp(this.fly.y+((down('Space') || this.jump)-down('KeyC'))*dt*5,.7,ceilingAt(this.map,this.fly.x,this.fly.z)-.23)
      this.jump=false
      return
    }
    if(!this.roaming) return
    const p=this.local
    if(p.wall) {
      if(down('Space') || this.jump) f=1
      if(down('ControlLeft') || down('ControlRight') || down('KeyC')) f=-1
      this.jump=false
    }
    this.elapsed+=dt
    // Predict the next fixed step and interpolate it at the display refresh rate.
    while(this.elapsed>0) {
      this.elapsed-=step
      this.previous={x:p.x,y:p.y,z:p.z}
      if(!p.vy && !s && !f && !this.jump && !this.attach && this.crouch===p.crouch && Math.abs(p.yaw-this.yaw)<.04 && Math.abs(p.pitch-this.pitch)<.04) continue
      const grab=this.view==='move' && !p.wall && f>.3 && (this.jump || p.vy>0 && down('Space'))
      const input={type:'move',s,f,yaw:this.yaw,pitch:this.pitch,jump:this.jump,run,n:p.n+1,attach:this.attach,grab,crouch:this.crouch}
      if(this.jump && p.vy===0) sound('jump')
      const latched=!!p.wall
      this.jump=this.attach=false
      move(p,input,this.map)
      if(!latched && input.attach && !p.wall) notify('Move closer to a wall or tall prop.',1500)
      if(latched!==!!p.wall) {
        this.previous=null
        this.rise=0
        if(p.wall) { this.crouch=false; this.placeCamera(p) }
        else { this.yaw=p.a+PI; this.pitch=-.09; this.zoom=1 }
        this.hud()
      } else if(!p.wall && !p.vy && p.y>this.previous.y) this.rise+=p.y-this.previous.y
      this.pending.push(input)
      if(this.pending.length>100) this.pending.shift()
      this.send(input)
    }
    this.visual={...p}
    if(this.previous) {
      for(const key of ['x','y','z']) this.visual[key]+=(this.previous[key]-p[key])*(-this.elapsed/step)
    }
    this.rise*=Math.exp(-dt*20)
    if((s || f) && !p.vy && !p.wall && this.now>(this.stepAt||0)) {
      sound('step')
      this.stepAt=this.now+(run?236:320)
    }
  }
  updateRigs(t,dt) {
    const {view,state,me}=this
    if(view!=='results') for(const [id,node] of this.actors) {
      const self=id===me.id,loc=self?(this.visual||this.local):node.loc
      if(!loc || !this.find(id)) continue
      let speed=0
      if(!self) {
        const k=1-Math.exp(-dt*15)
        speed=clamp(Math.hypot(loc.x-node.target.x,loc.z-node.target.z)*2.8,0,1)
        for(const key of ['x','y','z']) loc[key]+=(node.target[key]-loc[key])*k
        for(const key of ['a','yaw','pitch']) loc[key]+=diffAngle(node.target[key],loc[key])*k
        loc.pose=node.target.pose
        loc.vy=node.target.vy
        loc.wall=node.target.wall
        loc.crouch=node.target.crouch
      } else if(this.roaming) {
        speed=Number(Math.abs(this.stick.s)+Math.abs(this.stick.f)>.04 || ['KeyW','KeyS','KeyA','KeyD'].some(k=>this.keys.has(k)))
      }
      const hunter=this.huntingPlayer(this.find(id))
      node.actor.root.visible=!(hunter && (self || id===this.follow) || self && (this.firstPerson || this.painting && (this.keys.has('Space') || this.sample?.behind)))
      node.walk+=(speed-node.walk)*(1-Math.exp(-dt*19))
      const pose=loc.crouch?4:(!loc.wall && node.walk>.1 || hunter)?0:loc.pose
      if(node.actor.root.visible) setRig(node,loc,hunter?loc.yaw+PI:loc.a,pose,t,loc.wall?0:node.walk,loc.vy!==0)
      else node.blob.visible=false
    }
    const selected=this.focused()
    for(const [id,node] of this.bodies) {
      const p=this.find(id)
      if(!p || node.waiting) continue
      if(view==='preview') {
        node.actor.root.visible=p===selected
        if(p===selected) setRig(node,{x:0,y:25,z:0},t*.71,p.body.pose,t)
        node.blob.visible=false
      } else {
        const show=view==='results' || (!p.found && !(id===me.id && state.rules.mode==='echo'))
        node.actor.root.visible=show
        node.blob.visible=show && !p.body.wall
      }
    }
    if(this.warm) {
      this.warm.position.y=this.warm.userData.base??1.7
      this.warm.position.y+=Math.sin(t*2.32)*.19
      this.warm.lookAt(this.camera.position)
    }
  }
  focused() {
    const arr=this.state.players.filter(p=>p.body)
    return arr[this.focus%arr.length]
  }
  placeCamera(p) {
    this.zoom=1
    this.pitch=p.wall?0:-.14
    this.safeOrbit=null
    const center=position(p,heights[p.pose]*.52)
    let best=-1
    for(let i=0;i<12;i++) {
      const yaw=p.a+(p.wall?0:.19)+Math.ceil(i*.5)*(i%2?1:-1)*PI/6
      const dist=obstruction(this.map,center,center.clone().addScaledVector(circle(yaw,this.pitch),3.29),.08)
      if(dist>best) { this.yaw=yaw; best=dist }
      if(dist>2.91) break
    }
  }
  updateCamera() {
    const cam=this.camera, loc=this.visual||this.local
    const portrait=innerWidth<571 && innerHeight>innerWidth && this.painting
    if(portrait) cam.setViewOffset(innerWidth,innerHeight,0,Math.min(innerHeight*.091,88),innerWidth,innerHeight)
    else if(cam.view?.enabled) cam.clearViewOffset()
    const fov=this.hunting || this.firstPerson ? 70/this.zoom : this.painting || this.view==='preview' ? 50 : 64
    if(cam.fov!==fov) { cam.fov=fov; cam.updateProjectionMatrix() }
    if(this.hunting || this.firstPerson) {
      cam.position.copy(position(loc,eyeHeight(loc)-this.rise))
      cam.rotation.set(this.pitch,this.yaw,0,'YXZ')
    } else if(this.follow && this.actors.has(this.follow)) {
      const p=this.actors.get(this.follow).loc
      cam.position.copy(position(p,eyeHeight(p)))
      cam.rotation.set(p.pitch,p.yaw,0,'YXZ')
    } else if(this.fly) {
      cam.position.copy(this.fly)
      cam.rotation.set(this.pitch,this.yaw,0,'YXZ')
    } else {
      const preview=this.view==='preview'
      const result=this.view==='results'
      const p=preview?{x:0,y:25,z:0,pose:this.focused()?.body.pose||0}:result?this.focused()?.body:this.frozen?this.me.body:loc
      if(!p) return
      const target=position(p,this.view==='move' && !p.wall && !p.crouch?1.03:heights[p.crouch?4:p.pose]*.52)
      const dist=(this.painting?(portrait?3.59:2.94):preview?3.35:result?3.22:this.frozen?4.6:4.15)/this.zoom
      if(p.wall) {
        const face=Math.atan2(p.wall.nx,p.wall.nz)
        this.yaw=face+clamp(diffAngle(this.yaw,face),-1.42,1.42)
      }
      const direction=circle(this.yaw,this.pitch)
      const requested=target.clone().addScaledVector(direction,dist)
      requested.y=Math.max(preview?25.15:.24,requested.y)
      let reach=obstruction(this.map,target,requested,.075)
      if(this.painting || this.frozen || result || loc?.wall) {
        const previous=this.safeOrbit
        if(reach<Math.min(dist-.05,1.44) && previous && obstruction(this.map,target,previous.point,.075)>reach+.02) {
          requested.copy(previous.point)
          reach=obstruction(this.map,target,requested,.075)
          this.yaw=previous.yaw
          this.pitch=previous.pitch
        } else this.safeOrbit={point:requested,yaw:this.yaw,pitch:this.pitch}
      }
      cam.position.copy(target).addScaledVector(requested.clone().sub(target).normalize(),Math.max(.26,reach-.05))
      cam.lookAt(target)
    }
    cam.updateMatrixWorld()
  }
  intersection(object,x,y) {
    this.ray.setFromCamera({x:x/innerWidth*2-1,y:1-y/innerHeight*2},this.camera)
    return this.ray.intersectObject(object,true)[0]
  }
  snap(x,y) {
    if(this.now<this.shotAt) return
    const candidates=this.view==='warm'?[this.warm]:Array.from(this.bodies.values(),n=>n.actor.root).filter(g=>g.visible)
    this.ray.setFromCamera({x:x/innerWidth*2-1,y:1-y/innerHeight*2},this.camera)
    const hit=this.ray.intersectObjects(candidates,true)[0]
    let seen=hit && visible(this.map,this.camera.position,hit.point)
    // Thin decorations such as drapes and hanging laundry can hide a figure without blocking movement.
    const interior=this.stage.scene.userData.interior
    if(seen && interior) {
      this.ray.far=hit.distance-.02
      seen=!this.ray.intersectObject(interior,true).length
      this.ray.far=Infinity
    }
    this.shotAt=this.now+cooldown
    sound('snap')
    $('#flash')?.animate([{opacity:.49},{opacity:0}],{duration:185})
    if(this.view==='warm') {
      if(seen) {
        this.warmScore++
        this.burst(this.warm.position)
        this.flash('+1 practice snap','hit')
        this.shotAt=this.now+390
        for(let i=0;i<24;i++) {
          const x=Math.random()*16-8,z=Math.random()*14-8
          const y=heightAt(this.map,x,z,.5)+1.2
          if(y+.8>ceilingAt(this.map,x,z,.4) || !visible(this.map,this.camera.position,{x,y,z})) continue
          this.warm.position.set(x,y,z)
          this.warm.userData.base=y
          break
        }
        $('#warm-score').textContent=this.warmScore
      } else this.flash('Try again','miss')
      return
    }
    this.send(seen?{type:'snap',id:hit.object.parent.userData.id,x:hit.point.x,y:hit.point.y,z:hit.point.z}:{type:'snap'})
  }
  setTool(tool) {
    this.tool=tool
    for(const b of document.querySelectorAll('.paintbar .tool')) b.setAttribute('aria-pressed',String(b.dataset.act===tool))
    this.canvas.style.cursor=tool==='pick'?'crosshair':tool==='hand'?'grab':'none'
    this.cursor()
  }
  changeZoom(amount) {
    this.zoom=clamp(this.zoom*Math.exp(amount),this.hunting||this.firstPerson?1:.6,2.6)
    if(this.painting) {
      this.updateCamera()
      this.cursor()
    }
  }
  size(value) {
    this.radius=clamp(value,.016,.45)
    const slider=$('#radius')
    if(!slider) return
    slider.value=this.radius
    const size=Math.round(this.radius*200)
    $('#diameter').value=size+' cm'
    for(const button of document.querySelectorAll('.sizes button')) {
      button.setAttribute('aria-pressed',String(Number(button.value)===size))
    }
    this.cursor()
  }
  choose(color,fromWheel=false) {
    this.color=color
    $('#custom-color').value=color
    this.updateMixer?.(fromWheel)
    for(const b of document.querySelectorAll('.paintbar .swatch')) b.setAttribute('aria-pressed',String(b.dataset.act==='color:'+color))
    this.setTool('brush')
  }
  cursor() {
    const cursor=$('#brush-cursor')
    if(!cursor) return
    const sample=this.keys.has('Space')
    if(!this.pointer || this.tool!=='brush' && !sample) { cursor.hidden=true; return }
    const {x,y}=this.pointer
    const diameter=sample?31:this.radius*innerHeight/(Math.max(.15,this.camera.position.distanceTo(position(this.mine.root.position,heights[this.local.pose]/2))-.155)*Math.tan(this.camera.fov*PI/360))
    cursor.classList.toggle('sampling',sample)
    cursor.classList.toggle('fine',diameter<32)
    Object.assign(cursor.style,{left:x+'px',top:y+'px',width:diameter+'px',height:diameter+'px',color:this.color})
    cursor.hidden=false
  }
  sampleColor() {
    const {x,y,quiet}=this.sample
    this.sample=null
    if(!this.painting) return
    const gl=this.gl.getContext(),pixel=new Uint8Array(4)
    gl.readPixels(Math.floor(x*this.canvas.width/innerWidth),this.canvas.height-1-Math.floor(y*this.canvas.height/innerHeight),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
    this.choose('#'+Array.from(pixel.slice(0,3),v=>v.toString(16).padStart(2,'0')).join(''))
    if(quiet) return
    sound('paint')
    $('.values .picker').animate([{outline:'2px solid white'},{outline:'2px solid transparent'}],{duration:480})
  }
  stroke(point) {
    if(!this.drag.started) {
      this.saveUndo()
      if(!this.drag.erase) this.rememberColor()
      this.drag.started=true
    }
    this.mine.paint(point,this.radius,this.drag.erase?null:this.color)
    this.dirty=true
  }
  saveUndo() {
    if(this.undoStack.length>24) this.undoStack.shift()
    this.undoStack.push(this.mine.bytes.slice())
    this.redoStack.length=0
    this.historyTools()
  }
  rememberColor() {
    this.recent=[this.color,...this.recent.filter(c=>c!==this.color)].slice(0,7)
    const row=$('.palette')
    row.innerHTML=this.swatches()
  }
  historyTools() {
    if(!this.painting) return
    $('[data-act="undo"]').disabled=!this.undoStack.length
    $('[data-act="redo"]').disabled=!this.redoStack.length
  }
  flush() {
    if(!this.dirty || !this.mine) return
    this.dirty=false
    this.lastSent=this.now
    this.send({type:'skin',data:this.mine.encode(),finish:this.mine.finish.toArray()})
  }
  action(act,arg) {
    if(!this.active) return
    const p=this.local
    if(act==='inspect') {
      const n=this.state.players.filter(p=>p.body).length
      if(!n) return
      this.focus=mod(this.focus+Number(arg),n)
      const player=this.focused()
      if(this.view==='results') this.placeCamera(player.body)
      $('#inspect-name').textContent=player.name
      $('#inspect-score').textContent=this.view==='preview'?'Remember this disguise':player.found?'Caught by '+(this.find(player.found)?.name||'a seeker'):'Escaped!'
      return
    }
    if(act==='jump') { this.jump=true; return }
    if(act==='crouch' && this.roaming) {
      this.crouch=!this.crouch
      this.hud()
      return
    }
    if(act==='attach' && this.view==='move') { this.attach=true; return }
    if(act==='camera' && this.view==='move' && !p.wall) {
      this.third=!this.third
      this.zoom=1
      this.pitch=this.third?-.23:-.03
      this.hud()
      return
    }
    if(act==='snap' && this.hunting) return this.snap(innerWidth/2,innerHeight/2)
    if(act==='zoom') { this.changeZoom(Math.log(this.zoom>1.01?1/this.zoom:1.75)); return }
    if(act==='ping' && this.view==='seek' && this.now>=this.pingAt) {
      this.send({type:'ping'})
      return
    }
    if(this.frozen) {
      if(act==='chirp' && !this.me.found && this.now>=this.chirpAt) {
        this.send({type:'chirp'})
        this.chirpAt=this.now+chirpDelay
      }
      if(act==='watch') {
        const ids=this.state.players.filter(q=>this.huntingPlayer(q)).map(q=>q.id)
        this.follow=ids[ids.indexOf(this.follow)+1] || null
        this.fly=null
        this.hud()
      }
      if(act==='fly') {
        this.fly=this.fly?null:this.camera.position.clone()
        this.follow=null
        this.hud()
      }
      return
    }
    if(this.state.phase!=='paint' || this.me.role!=='hide') return
    if(act==='ready') {
      if(p.vy) return notify('Land before locking in.')
      this.flush()
      this.send({type:'ready',ready:!this.me.ready})
      if(!this.me.ready) sound('ready')
      return
    }
    if(this.me.ready) return
    if(act==='paint') {
      if(p.vy) return notify('Land before painting.')
      this.release()
      if(this.painting) {
        this.flush()
        this.view='move'
        this.yaw=this.oldYaw??this.yaw
        this.pitch=this.oldPitch??-.14
        this.captureMouse()
      } else {
        this.view='paint'
        this.oldYaw=this.yaw
        this.oldPitch=this.pitch
        this.placeCamera(p)
        this.pointer={x:innerWidth/2,y:innerHeight/2}
        this.tool='brush'
      }
      this.zoom=1
      this.hud()
      return
    }
    if(act==='pose' || act==='turn' || act==='turn-back') {
      if(act==='pose') {
        p.pose=mod((p.crouch?4:p.pose)+1,poses.length)
        this.crouch=p.crouch=false
        if(this.firstPerson) {
          this.third=true
          this.pitch=-.19
          this.zoom=1
        }
        this.hud()
      }
      else p.a+=act==='turn'?PI/8:-PI/8
      this.send({type:'pose',pose:p.pose,angle:p.a,crouch:p.crouch})
      return
    }
    if(!this.painting) return
    if(act==='color') return this.choose(arg)
    if(act==='size') { this.setTool('brush'); return this.size(Number(arg)/200) }
    if(['hand','brush','pick'].includes(act)) { this.setTool(act); return }
    if(act==='fill' || act==='erase') {
      this.saveUndo()
      if(act==='fill') { this.rememberColor(); this.mine.fill(this.color) }
      else { this.mine.bytes.set(this.mine.base); this.mine.draw(false) }
      this.dirty=true
      sound('paint')
      this.setTool('brush')
    }
    if(act==='undo' || act==='redo') {
      const [from,to]=act==='undo'?[this.undoStack,this.redoStack]:[this.redoStack,this.undoStack]
      if(!from.length) return
      to.push(this.mine.bytes.slice())
      this.mine.bytes.set(from.pop())
      this.mine.draw()
      this.dirty=true
      this.historyTools()
    }
  }
  swatches() {
    const palette=[this.map.theme.floor,this.map.theme.accent,'#ffc635','#f27a37','#f24f78','#48b771','#14c9cc','#437fe6','#764cd5','#a06740','#ffffff','#242439']
    palette.push('#d6aa6a','#7f4645','#fbe5bd','#9b6b55','#753f20','#341d18','#221615','#181315','#16180d','#364127','#555c2a','#7d8746','#3f5355','#888271','#b59e89','#070807')
    return [...this.recent,...palette.filter(c=>!this.recent.includes(c))].slice(0,28)
      .map(c=>`<button class="swatch" aria-label="Paint ${c}" data-act="color:${c}" aria-pressed="${c===this.color}" style="--color:${c}">${icon('Check')}</button>`).join('')
  }
  paintbar() {
    return `<div class="paintbar">
      ${paintOptions(this)}
      <div class="paint-tools">
        ${toolbar('brush','Paintbrush','Brush (B) · Hold Shift to erase')}${toolbar('pick','Pipette','Sample a color from the scene (I)')}${toolbar('fill','PaintBucket','Fill whole body (G)')}${toolbar('hand','Hand','Drag to orbit')}
        ${toolbar('undo','Undo2','Undo (Z)')}${toolbar('redo','Redo2','Redo (Y)')}${toolbar('erase','Eraser','Clear all paint (X)')}
        <div class="sizes"><label for="radius">Size</label>
          ${[4,10,19,36,65].map((n,i)=>`<button data-act="size:${n}" title="${n} cm" aria-label="${n} cm brush" value="${n}" style="--dot:${4+3*i}px"></button>`).join('')}
          <output id="diameter" for="radius"></output>
        </div>
        <input type="range" min=".016" max=".45" step=".001" id="radius" aria-label="Brush size" title="Scroll or right-drag to resize" value="${this.radius}">
      </div>
      <div class="palette">${this.swatches()}</div>
    </div>`
  }
  hud() {
    const {state,me,view}=this
    const count=state.players.filter(q=>q.body && !q.found && (state.rules.mode!=='echo' || q.id!==me.id)).length
    const seeking=view==='seek', warm=view==='warm', moveMode=view==='move', preview=view==='preview', ready=view==='locked'
    let label={seek:'Seek',warm:'Warm up',move:'Hide',paint:'Paint',locked:'Locked in',watch:me.found?'Caught':'Stay hidden',preview:'Sneak peek'}[view]
    const paintReady=state.phase==='paint' && me.role==='hide'
    const controls=this.roaming || this.fly
    const latched=moveMode && this.local.wall
    const short=touch||innerWidth<740
    const message=warm?'Photograph the floating target while hiders paint.':
      moveMode?latched?'Clinging. Move along the wall or drop to let go.':'Jump toward a wall to cling or press E nearby.':
      ready?'Waiting for the other hiders…':
      this.painting?this.tool==='pick'?'Select a color anywhere in the scene.':'Paint your disguise. Scroll to resize the brush.':
      seeking?'Photograph the hidden players.':preview?'Remember the disguises!':
      this.follow?'Watching '+escape(this.find(this.follow)?.name||'a seeker'):this.fly?'Free camera':me.found?'Spectate until the round ends.':'Stay still. Chirp to risk a clue for bonus points.'
    const hints=(latched?hotkey('Space','Climb')+hotkey('Ctrl','Descend')+hotkey('A D','Slide')+hotkey('Shift','Drop'):
      hotkey('WASD','Move')+hotkey('Mouse','Look')+hotkey('Space',moveMode?'Jump / cling':'Jump')+hotkey('Shift','Sprint')+hotkey('C',this.crouch?'Stand':'Crouch'))+'<span id="lock-hint"></span>'
    const editHelp=hotkey('Wheel','Size')+hotkey('Space','Sample')+hotkey('Shift','Erase')+hotkey('Middle','Orbit')+hotkey('Alt + wheel','Zoom')
    ui.innerHTML=`
      <div class="hud" data-view="${view}">
        <div class="hud-top">
          <div class="location"><span>${state.practice?'Practice':'Round '+state.round+' / '+state.total}</span><b>${this.map.theme.name}</b></div>
          <div class="clock ${this.hunting?'coral':''}">${icon('Hourglass')}<span>${label}</span><b id="timer">–:––</b></div>
          <div class="hud-right">
            ${paintReady?`<button class="pill lock" data-act="ready">${icon(ready?'Pencil':'Check')}${ready?'Edit':'Lock in'}${short?'':'<kbd>Enter</kbd>'}</button>`:''}
            ${state.phase==='seek'?`<div class="pill remaining">${icon('Eye')}<b>${count}</b><span>left</span></div>`:''}
            ${warm?`<div class="pill remaining">${icon('Camera')}<b id="warm-score">${this.warmScore}</b></div>`:''}
            ${panelButton('pause','Menu','Game menu')}
          </div>
        </div>
        <div id="objective" class="${preview || this.frozen || ready?'sticky':''}">${message}</div>
        ${this.hunting?`<div class="focus-mark"><i></i><i></i><i></i><i></i></div><div class="reticle">${icon('Crosshair')}</div><div id="flash"></div>`:''}
        <div id="reaction" hidden></div>
        ${this.roaming && !touch?'<div id="capture" hidden>Click to look around</div>':''}
        <div id="direction" hidden>${icon('Navigation')}<span></span></div>
        <div id="callout" hidden>${icon('Bird')}Chirp!</div>
        ${this.painting?'<div id="brush-cursor" hidden></div>':this.firstPerson?'<div class="reticle mark"></div>':''}
        ${preview?this.showcase():''}
        <div class="hud-bottom ${this.painting?'editing':''}">
          ${this.painting?this.paintbar():''}
          <div class="quick">
            ${moveMode || this.painting ? `
              ${this.painting?toolbar('turn-back','RotateCcw','Turn left'):''}
              ${compact('pose','PersonStanding','<span id="pose-name">'+poses[this.crouch?4:this.local.pose]+'</span>',short?'':'Q')}
              ${this.painting?toolbar('turn','RotateCw','Turn right (E)'):''}
              ${moveMode?compact('attach','Magnet',latched?'Drop':'Cling',short?'':'E'):''}
              ${moveMode && !latched && !short?compact('camera','Eye',this.third?'First person':'Third person','B'):''}
              ${compact('paint',this.painting?'Footprints':'Palette',this.painting?'Move':'Paint',short?'':'F')}
            `:''}
            ${this.hunting?`
              ${compact('snap','Camera','Snap',short?'':'F')}
              ${seeking?compact('ping','Radio','<span id="ping-text">Clue</span>',short?'':'R'):''}
              ${toolbar('zoom','ZoomIn','Toggle zoom')}
            `:''}
            ${this.frozen?`
              ${compact('watch','Eye',this.follow?'Next view':'Watch',short?'':'F')}
              ${compact('fly','Compass',this.fly?'Orbit':'Fly')}
              ${me.found?'':compact('chirp','Bird','<span id="chirp-text">Chirp</span>',short?'':'H')}`:''}
            ${touch && this.painting?toolbar('zoom','ZoomIn','Toggle zoom'):''}
          </div>
          ${controls && !touch?`<div class="keybar">${this.fly?'WASD to fly · Space up · C down':hints}</div>`:''}
          ${this.painting && !touch?`<div class="keybar">${editHelp}</div>`:''}
        </div>
        ${touch && controls?'<div id="joystick"><i></i></div>'+panelButton('jump','MoveUp','Jump','jump'):''}
      </div>`
    this.canvas.style.cursor=this.hunting?'crosshair':'grab'
    this.updateMixer=this.painting ? connectMixer(this) : null
    if(this.painting) { this.setTool(this.tool); this.size(this.radius); this.historyTools() }
    else if(this.roaming) {
      this.canvas.style.cursor='crosshair'
      this.mouseHint()
    }
    if(preview) this.action('inspect','0')
    this.hudTime()
  }
  hudTime() {
    if(this.view==='results') return
    const seconds=Math.max(0,Math.ceil((this.state.ends-this.now)/1000))
    if(this.lastSecond!==seconds) {
      if(seconds<=5 && seconds>0) sound('tick')
      if(this.view==='preview' && this.lastSecond>=0) this.action('inspect','1')
      this.lastSecond=seconds
    }
    const timer=$('#timer')
    if(!timer) return
    const label=timeText(seconds)
    if(timer.textContent!==label) timer.textContent=label
    timer.parentNode.classList.toggle('urgent',seconds<=10)
    if(this.painting && seconds<=2 && this.now-(this.lastSent||0)>100) this.flush()
    const cooling=(action,end,txt)=>{
      const btn=$('[data-act="'+action+'"]')
      if(!btn) return
      const wait=Math.max(0,Math.ceil((end-this.now)/1000))
      if(btn.disabled!==!!wait) btn.disabled=!!wait
      const span=btn.querySelector('span')
      const val=wait?txt+' '+wait+'s':txt
      if(span && span.textContent!==val) span.textContent=val
    }
    if(this.hunting) {
      cooling('ping',this.pingAt,'Clue')
      cooling('snap',this.shotAt,'Snap')
      $('.reticle').classList.toggle('loading',this.now<this.shotAt)
    }
    if(this.frozen) cooling('chirp',this.chirpAt,'Chirp')
    if(this.warning && this.now>this.warning.until) { $('#reaction').hidden=true; this.warning=null }
    const compass=$('#direction')
    if(this.ping && this.ping.until>this.now) {
      compass.hidden=false
      compass.firstElementChild.style.transform='rotate('+(-diffAngle(this.ping.yaw,this.yaw)-PI/4)+'rad)'
      compass.lastElementChild.textContent=this.ping.near?'Nearby':'Farther away'
    } else compass.hidden=true
    const mark=$('#callout')
    mark.hidden=true
    if(this.chirp && this.now<this.chirp.until) {
      const body=this.find(this.chirp.id)?.body
      if(body) {
        const loc=position(body,1.83).project(this.camera)
        if(loc.z<1) {
          mark.hidden=false
          mark.style.left=clamp(loc.x*50+50,8,92)+'%'
          mark.style.top=clamp(-loc.y*50+50,16,85)+'%'
        }
      }
    }
  }
  loop(time) {
    if(!this.active) return
    const dt=Math.max(0,Math.min(.1,(time-this.last)/1000))
    this.last=time
    this.movement(dt)
    this.updateRigs(time/1000,dt)
    this.updateCamera()
    this.stage.update(time/1000)
    if(this.animated.length) this.sparks(time)
    this.gl.render(this.stage.scene,this.camera)
    if(this.firstPerson && !this.loading) {
      this.brush??=makeBrush()
      this.brush(this.gl,this.camera.aspect,time/1000,this.actors.get(this.me.id).walk,this.color)
    }
    if(this.sample) this.sampleColor()
    if(this.dirty && this.now-(this.lastSent||0)>420) this.flush()
    this.hudTime()
    this.raf=requestAnimationFrame(this.loop)
  }
}
