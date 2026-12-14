import * as T from 'three'
import { mannequin } from './actor.js'
import { makeInterior, disposeTree, shadowMaterial } from './interior.js'
import { makeViewfinder } from './viewfinder.js'
import { makeLighting } from './lighting.js'
import { edge, mapFor } from './levels.js'
import { move, heightAt, ceilingAt, eyeHeight, obstruction, sizeOf, wallDepth, canRelocate, copyProp, visible, step, clamp, diffAngle, cooldown, pingDelay, chirpDelay, timeText } from './rules.js'
import { settings,sound } from './sound.js'
import { $,ui,modal,notify,escape,icon,panelButton,fullscreenButton } from './ui.js'

const PI=Math.PI
const position=(p,h=0)=>new T.Vector3(p.x,p.y+h,p.z)
const circle=(yaw,pitch)=>new T.Vector3(Math.sin(yaw)*Math.cos(pitch),-Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch))
const hotkey=(key,label)=>'<kbd>'+key+'</kbd>'+label
const compact=(act,symbol,label,key='')=>`<button class="pill" data-act="${act}"${label?'':' aria-label="Rotate '+(act==='turn:1'?'left':'right')+'"'}>${icon(symbol)}${label}${key?'<kbd>'+key+'</kbd>':''}</button>`
const toolbar=(act,symbol,label)=>panelButton(act,symbol,label,'tool')
const touch=matchMedia('(pointer:coarse)').matches
const mod=(n,total)=>(n+total)%total

function rigNode(player,hunter,scene,shadow) {
  const root=new T.Group()
  root.userData.id=player.id
  const blob=new T.Mesh(new T.PlaneGeometry(1,1),shadow)
  root.visible=blob.visible=false
  scene.add(root,blob)
  return {root,blob,shadow,tint:player.tint,hunter,walk:0}
}

function setRig(node,loc,map,stage,t,preview=false) {
  const {root,blob}=node
  if(node.prop!==loc.prop) {
    if(node.walker) disposeTree(node.walker.root)
    node.prop=loc.prop
    root.clear()
    node.walker=loc.prop==null?mannequin(node.tint,node.hunter):null
    const model=node.walker?.root || stage.props.copy(loc.prop)
    model.position.set(0,0,0)
    root.add(model)
  }
  if(preview) {
    const {w,h,d}=map.props[loc.prop]
    root.scale.setScalar(1.73/Math.max(w,h,d))
    root.position.set(0,25,0)
    root.rotation.y=t*.71
    blob.visible=false
    return
  }
  root.position.set(loc.x,loc.y,loc.z)
  root.rotation.y=node.hunter?loc.yaw+PI:loc.a
  const shape=sizeOf(map,loc),{rx,rz,h}=shape
  const air=!!loc.vy
  node.walker?.animate(t,node.walk,air,loc.crouch,loc.wall)
  blob.material=node.shadow
  if(loc.wall) {
    const {nx,nz}=loc.wall
    const depth=wallDepth(shape,loc.wall)-.03
    blob.rotation.set(0,Math.atan2(nx,nz),0)
    blob.position.set(loc.x-nx*depth,loc.y+h*.5,loc.z-nz*depth)
    blob.scale.set((nx?rz:rx)*3.2,h*1.35,1)
  } else {
    blob.rotation.set(-PI/2,loc.a,0,'YXZ')
    blob.position.set(loc.x,loc.y+.021,loc.z)
    if(node.walker) blob.scale.set(rx*3.8,rz*3.8,1)
    else {
      const footprint=stage.props.floorShadow(loc.prop)
      blob.material=footprint.material
      blob.scale.set(footprint.width,footprint.depth,1)
    }
  }
  blob.visible=!air
}

export class Game {
  constructor(send,pause) {
    this.send=send
    this.pause=pause
    this.canvas=$('#scene')
    this.gl=new T.WebGLRenderer({canvas:this.canvas,antialias:true,powerPreference:'high-performance'})
    this.lighting=makeLighting(this.gl)
    this.camera=new T.PerspectiveCamera(67,1,.028,130)
    this.camera.rotation.order='YXZ'
    this.ray=new T.Raycaster()
    this.keys=new Set()
    this.stick={s:0,f:0}
    this.actors=new Map()
    this.bodies=new Map()
    this.animated=[]
    this.bindInput()
    this.loop=this.loop.bind(this)
  }
  resize() {
    const quality=settings.quality
    const pixels=quality==='high'?3800000:quality==='low'?1250000:1950000
    const ratio=quality==='low'?.78:Math.min(devicePixelRatio,quality==='high'?2:1.35)
    this.gl.setPixelRatio(Math.min(ratio,Math.sqrt(pixels/(innerWidth*innerHeight))))
    this.gl.setSize(innerWidth,innerHeight,false)
    this.lighting.resize(this.canvas.width,this.canvas.height,quality)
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
    this.lighting.resize(1,1,'low')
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
    this.stick={s:0,f:0}
    this.jump=this.attach=false
    const stick=$('#joystick i')
    if(stick) stick.style.transform=''
  }
  captureMouse() {
    if(touch || !this.active || !this.mouseLook || this.locked || modal.open || document.activeElement?.matches('input[type=text]')) return
    if(!this.canvas.requestPointerLock) { this.freeLook=true; this.mouseHint(); return }
    this.canvas.requestPointerLock()?.catch(()=>this.mouseHint())
  }
  mouseHint() {
    const hint=$('#lock-hint')
    if(hint) hint.textContent=this.locked?'V  Cursor':this.freeLook?'Mouse to look':'Click to look'
    if($('#capture')) $('#capture').hidden=this.locked || this.freeLook
  }
  get now() { return Date.now()+this.state.clockOffset }
  get frozen() { return this.view==='watch' }
  get hunting() { return this.view==='seek' || this.view==='warm' }
  get firstPerson() { return this.view==='move' && !this.third && !this.local.wall }
  get roaming() { return ['seek','warm','move'].includes(this.view) }
  get mouseLook() { return this.roaming || !!this.fly }
  get locked() { return document.pointerLockElement===this.canvas }
  find(id) { return this.state.players.find(p=>p.id===id) }
  huntingPlayer(p) {
    return p.role==='seek' || (this.state.phase!=='hide' && (this.state.rules.mode==='echo' || (this.state.rules.mode==='switch' && p.found)))
  }
  sync(state,prev) {
    const changed=!this.active || state.phase!==prev?.phase || state.round!==prev?.round
    this.state=state
    this.me=this.find(state.me)
    const {me}=this
    const {phase,players}=state
    const view=phase==='preview'?'preview':
      phase==='hide'?(me.role==='seek'?'warm':me.ready?'locked':'move'):
      this.huntingPlayer(me)?'seek':!me.ready && canRelocate(state.rules.mode,me)?'move':'watch'
    const switching=changed || view!==this.view
    if(switching) {
      this.release(view==='seek')
      this.local=me.pos && {...me.pos}
      this.previous=this.visual=null
      this.rise=0
      this.pending=[]
      this.yaw=me.pos?.yaw||0
      this.pitch=me.pos?.pitch??-.19
      this.crouch=!!me.pos?.crouch
      this.third=me.pos?.prop!=null
      this.view=view
      this.elapsed=0
      this.safeOrbit=null
      this.ping=null
      this.warning=null
      this.fly=null
      this.follow=null
      this.zoom=1
      this.focus=0
      this.warmScore=0
      this.revealing=false
      this.captured=-Infinity
      this.chirp=null
      this.lastSecond=-1
      this.shotAt=state.shotAt
      this.pingAt=state.pingAt
      this.chirpAt=state.chirpAt
      if(changed && phase==='seek') sound('ready')
      if(!changed && view==='seek') notify('You’re a seeker now. Find the others!')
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
      const stage=this.stage=makeInterior(this.map,this.lighting.mirror)
      document.body.classList.add('indoor')
      this.loading=!!stage.ready
      document.body.dataset.map=this.map.theme.name
      document.body.style.setProperty('--stage-preview','url("'+this.map.theme.id+'.webp")')
      document.body.classList.toggle('loading',this.loading)
      stage.ready?.then(()=>{
        if(this.stage!==stage) return disposeTree(stage.scene)
        this.lighting.prepare(stage.scene)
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
      this.shadow=shadowMaterial(.48)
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
      if((phase==='hide' && p.pos) || (phase==='seek' && this.huntingPlayer(p))) {
        if(!this.actors.has(p.id)) {
          const node=rigNode(p,this.huntingPlayer(p),scene,this.shadow)
          this.actors.set(p.id,node)
          node.loc={...p.pos}
        }
        const actor=this.actors.get(p.id)
        actor.target={...p.pos}
      }
      if(p.body) {
        if(!this.bodies.has(p.id)) this.bodies.set(p.id,rigNode(p,false,scene,this.shadow))
        const node=this.bodies.get(p.id)
        node.loc={...p.body}
        node.target=p.body
      }
    }
    for(const nodes of [this.actors,this.bodies]) {
      for(const [id,node] of nodes) if(!this.find(id)) this.removeRig(nodes,id,node)
    }
    if(switching) {
      if(this.frozen) this.placeCamera(me.body)
      else if(this.view==='locked' || this.local?.wall) this.placeCamera(this.local)
    }
    const catches=players.filter(p=>p.found).length
    if(switching || catches!==prev?.players.filter(p=>p.found).length || players.length!==prev?.players.length) this.hud()
    this.updateCamera()
    if(switching && navigator.userActivation?.isActive) this.captureMouse()
  }
  removeRig(nodes,id,node) {
    if(node.walker) disposeTree(node.walker.root)
    node.root.removeFromParent()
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
    this.me=this.find(state.me)
    this.stage.props.select(null)
    this.view='results'
    this.focus=0
    this.revealing=false
    this.pitch=-.33
    this.yaw=.35
    this.zoom=1
    this.follow=null
    this.fly=null
    for(const node of this.actors.values()) { node.root.visible=false; node.blob.visible=false }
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
        const node=this.actors.get(id) || this.bodies.get(id)
        if(!node) continue
        node.target=loc
        if(!this.actors.has(id)) this.find(id).body=loc
        if(id===this.me.id && this.local && loc.n<=this.local.n) {
          this.pending=this.pending.filter(cmd=>cmd.n>loc.n)
          const predicted={...loc}
          for(const input of this.pending) move(predicted,input,this.map)
          const {x,y,z,vy,wall,crouch,prop,a}=predicted
          const changed=!!this.local.wall!==!!wall || this.local.prop!==prop
          Object.assign(this.local,{x,y,z,vy,wall,crouch,prop,a})
          if(changed) {
            this.previous=this.visual=null
            this.rise=0
            this.third=prop!=null
            this.crouch=crouch
            this.zoom=1
            if(this.third && !wall) this.pitch=-.2
            this.hud()
          }
        }
      }
    }
    if(m.type==='form' && this.local) {
      this.event({type:'frame',list:[[this.me.id,m.pos]]})
      sound('copy')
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
        if(this.revealing) $('.reveal').click()
        else if(this.view!=='results') this.pause()
        return
      }
      if(e.code==='Space' || e.code.startsWith('Arrow') || this.roaming && e.key==='Control') e.preventDefault()
      this.keys.add(e.code)
      if(e.repeat || this.loading) return
      if(e.code==='KeyG' && !e.metaKey && !e.ctrlKey && !e.altKey) $('#ui [data-act="full"]')?.click()
      if(e.code==='KeyV' && this.mouseLook) {
        if(this.locked) {
          document.body.classList.add('cursor-released')
          this.release()
        }
        else this.captureMouse()
        return
      }
      if(e.code==='Enter' && $('#ui [data-act="ready"]')) {
        e.preventDefault()
        this.action('ready')
      }
      if(e.code==='Space' && this.roaming && !this.local.wall) this.jump=true
      if(e.key==='Shift' && this.view==='move' && this.local.wall) this.attach=true
      if(e.code==='KeyF') this.action(this.hunting?'snap':this.frozen?'watch':'copy')
      if(e.code==='KeyE' && this.view==='move') this.action('attach')
      if(e.code==='KeyB' && this.view==='move') this.action('camera')
      if(e.code==='KeyC' && this.roaming && !this.local.wall) this.action('crouch')
      if(e.code==='KeyR' && this.view==='seek') this.action('ping')
      if(this.view==='move') {
        if(e.code==='KeyQ' || e.code==='KeyR') this.action('turn',e.code==='KeyQ'?1:-1)
        if(e.code==='KeyX') this.action('reset')
      }
      if(e.code==='KeyH' || e.code==='Digit1') this.action('chirp')
      if(e.code==='Digit5' && this.frozen) this.action('fly')
    })
    window.addEventListener('keyup',e=>this.keys.delete(e.code))
    canvas.addEventListener('contextmenu',e=>e.preventDefault())
    canvas.addEventListener('wheel',e=>{
      if(!this.active || modal.open) return
      e.preventDefault()
      const delta=clamp(e.deltaY*(e.deltaMode===1?32:e.deltaMode===2?120:1),-150,150)
      this.changeZoom(-delta*.0015)
    },{passive:false})
    canvas.addEventListener('pointerdown',e=>{
      if(!this.active || modal.open || this.loading || this.drag) return
      const {clientX:x,clientY:y}=e
      if(e.pointerType==='mouse') {
        if(this.mouseLook) {
          if(!this.locked && !this.freeLook) return this.captureMouse()
          if(e.button===0 && this.roaming) this.action(this.hunting?'snap':'copy')
          return
        }
        if(e.button!==2) return
      }
      canvas.setPointerCapture(e.pointerId)
      this.drag={id:e.pointerId,x,y,dist:0}
    })
    canvas.addEventListener('pointermove',e=>{
      if(!this.active || modal.open || this.loading) return
      if(this.mouseLook && (this.locked || (this.freeLook && e.pointerType==='mouse'))) {
        if(!(e.buttons&1)) this.look(e.movementX,e.movementY)
        return
      }
      const {clientX:x,clientY:y}=e,drag=this.drag
      if(!drag || drag.id!==e.pointerId) return
      const dx=x-drag.x,dy=y-drag.y
      drag.dist+=Math.hypot(dx,dy)
      this.look(dx,dy)
      drag.x=x; drag.y=y
    })
    const up=e=>{
      if(!this.drag || this.drag.id!==e.pointerId) return
      if(e.button===0 && e.type==='pointerup' && this.drag.dist<6) {
        if(this.hunting) this.snap(e.clientX,e.clientY)
        else if(this.view==='move') this.copy(e.clientX,e.clientY)
      }
      this.drag=null
    }
    canvas.addEventListener('pointerup',up)
    canvas.addEventListener('pointercancel',up)
    document.addEventListener('pointerlockchange',()=>{
      if(this.locked) document.body.classList.remove('cursor-released')
      this.mouseHint()
      if(!this.locked && !this.unlocking && this.active && this.mouseLook && !modal.open) this.pause()
      this.unlocking=false
    })
    document.addEventListener('pointerlockerror',()=>{
      if(!this.active || !this.mouseLook) return
      this.freeLook=true
      this.mouseHint()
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
      const latched=p.wall
      this.jump=this.attach=false
      move(p,input,this.map)
      if(!latched && input.attach && !p.wall) notify('Move closer to a wall or tall prop.',1500)
      if(!!latched!==!!p.wall) {
        this.previous=null
        this.rise=0
        if(p.wall) { this.crouch=false; this.placeCamera(p) }
        else { this.yaw=diffAngle(Math.atan2(latched.nx,latched.nz)+PI,0); this.pitch=-.09; this.zoom=1 }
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
  interpolate({loc,target},dt) {
    const k=loc.prop===target.prop?1-Math.exp(-dt*15):1
    for(const key of ['x','y','z']) loc[key]+=(target[key]-loc[key])*k
    for(const key of ['a','yaw','pitch']) if(target[key]!=null) loc[key]=loc[key]==null?target[key]:loc[key]+diffAngle(target[key],loc[key])*k
    loc.prop=target.prop
    loc.vy=target.vy
    loc.wall=target.wall
    loc.crouch=target.crouch
  }
  updateRigs(t,dt) {
    if(this.loading) return
    const {view,state,me}=this
    if(view!=='results') for(const [id,node] of this.actors) {
      const self=id===me.id,loc=self?(this.visual||this.local):node.loc
      if(!loc || !this.find(id)) continue
      let speed=0
      if(!self) {
        speed=clamp(Math.hypot(loc.x-node.target.x,loc.z-node.target.z)*2.8,0,1)
        this.interpolate(node,dt)
      } else if(this.roaming) {
        speed=Number(Math.abs(this.stick.s)+Math.abs(this.stick.f)>.04 || ['KeyW','KeyS','KeyA','KeyD'].some(k=>this.keys.has(k)))
      }
      node.root.visible=!(node.hunter && (self || id===this.follow) || self && this.firstPerson)
      node.walk+=(speed-node.walk)*(1-Math.exp(-dt*19))
      if(node.root.visible) setRig(node,loc,this.map,this.stage,t)
      else node.blob.visible=false
    }
    const selected=view==='preview' && this.focused()
    for(const [id,node] of this.bodies) {
      const p=this.find(id)
      const self=id===me.id
      node.root.visible=!!p?.body && (view==='preview'?p===selected:view==='results' || (!p.found && !(self && (state.rules.mode==='echo' || this.firstPerson))))
      if(!node.root.visible) { node.blob.visible=false; continue }
      let loc=p.body
      if(state.phase==='seek' && !p.ready && canRelocate(state.rules.mode,p)) {
        if(self) loc=this.visual || this.local
        else { this.interpolate(node,dt); loc=node.loc }
      }
      setRig(node,loc,this.map,this.stage,t,view==='preview')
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
    const center=position(p,sizeOf(this.map,p).h*.5)
    const face=p.wall?Math.atan2(p.wall.nx,p.wall.nz):p.a+.19
    // At the start of the search, other players may still be standing on the spawn grid.
    const blockers=[]
    if(this.view!=='results') for(const [id,{loc}] of this.actors) {
      if(id===this.me.id) continue
      const {rx,rz,h}=sizeOf(this.map,loc)
      const box=new T.Box3().setFromCenterAndSize(position(loc,h*.5),new T.Vector3(rx*2+.32,h+.2,rz*2+.32))
      if(!box.containsPoint(center)) blockers.push(box)
    }
    const ray=new T.Ray(center),point=new T.Vector3()
    let best=-1
    for(let i=0;i<12;i++) {
      const yaw=face+Math.ceil(i*.5)*(i%2?1:-1)*(p.wall?.236:PI/6)
      ray.direction.copy(circle(yaw,this.pitch))
      let dist=obstruction(this.map,center,ray.at(3.29,point),.08)
      for(const box of blockers) if(ray.intersectBox(box,point)) dist=Math.min(dist,point.distanceTo(center))
      if(dist>best) { this.yaw=yaw; best=dist }
      if(dist>2.91) break
    }
  }
  updateCamera() {
    const cam=this.camera, loc=this.visual||this.local
    const fov=this.hunting || this.firstPerson ? 70/this.zoom : this.view==='preview' ? 50 : 64
    if(cam.fov!==fov) { cam.fov=fov; cam.updateProjectionMatrix() }
    if(this.hunting || this.firstPerson) {
      cam.position.copy(position(loc,eyeHeight(loc,this.map)-this.rise))
      cam.rotation.set(this.pitch,this.yaw,0,'YXZ')
    } else if(this.follow && this.actors.has(this.follow)) {
      const p=this.actors.get(this.follow).loc
      cam.position.copy(position(p,eyeHeight(p,this.map)))
      cam.rotation.set(p.pitch,p.yaw,0,'YXZ')
    } else if(this.fly) {
      cam.position.copy(this.fly)
      cam.rotation.set(this.pitch,this.yaw,0,'YXZ')
    } else {
      const preview=this.view==='preview'
      const result=this.view==='results'
      const p=preview?{x:0,y:25,z:0}:result?this.focused()?.body:this.frozen?this.me.body:loc
      if(!p) return
      const {h,rx,rz}=sizeOf(this.map,p)
      const aiming=this.view==='move' && !p.wall
      const target=position(p,preview?.76:aiming?Math.min(h+.22,ceilingAt(this.map,p.x,p.z)-p.y-.14)-this.rise:h*.5)
      const dist=(preview?3.35:aiming?Math.max(3,rx*2+1,rz*2+1):clamp(Math.max(h,2*rx,2*rz)*2.1,1.56,6.4))/this.zoom
      if(p.wall) {
        const face=Math.atan2(p.wall.nx,p.wall.nz)
        this.yaw=face+clamp(diffAngle(this.yaw,face),-1.42,1.42)
      }
      const direction=circle(this.yaw,this.pitch)
      const requested=target.clone().addScaledVector(direction,dist)
      requested.y=Math.max(preview?25.15:.24,requested.y)
      const support=p.wall && this.map.items[p.wall.index]
      let reach=obstruction(this.map,target,requested,.075,support)
      if(this.frozen || result || loc?.wall) {
        const previous=this.safeOrbit
        if(reach<Math.min(dist-.05,1.44) && previous && obstruction(this.map,target,previous.point,.075,support)>reach+.02) {
          requested.copy(previous.point)
          reach=obstruction(this.map,target,requested,.075,support)
          this.yaw=previous.yaw
          this.pitch=previous.pitch
        } else this.safeOrbit={point:requested,yaw:this.yaw,pitch:this.pitch}
      }
      cam.position.copy(target).addScaledVector(requested.clone().sub(target).normalize(),Math.max(.26,reach-.05))
      cam.lookAt(target)
    }
    cam.updateMatrixWorld()
  }
  snap(x,y) {
    if(this.now<this.shotAt) return
    const candidates=this.view==='warm'?[this.warm]:Array.from(this.bodies.values(),n=>n.root).filter(g=>g.visible)
    this.ray.setFromCamera({x:x/innerWidth*2-1,y:1-y/innerHeight*2},this.camera)
    const hit=this.ray.intersectObjects(candidates,true)[0]
    const id=hit?.object.parent.parent?.userData.id
    const seen=hit && visible(this.map,this.camera.position,hit.point,this.find(id)?.body?.wall)
      && !this.stage.props.blocked(this.ray.ray,hit.distance-.02)
    this.shotAt=this.now+cooldown
    this.captured=performance.now()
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
    this.send(seen?{type:'snap',id,x:hit.point.x,y:hit.point.y,z:hit.point.z}:{type:'snap'})
  }
  changeZoom(amount) {
    this.zoom=clamp(this.zoom*Math.exp(amount),this.hunting||this.firstPerson?1:.6,2.6)
  }
  aim() {
    const id=this.stage.props.aim(this.camera,this.local)
    const reason=id==null?'':this.local.vy?'Land to copy':copyProp({...this.local},this.map,id)?'':'No room for'
    if(id===this.aimed && reason===this.copyHint) return
    this.aimed=id
    this.copyHint=reason
    this.stage.props.select(id,!!reason)
    const label=$('#copy-label')
    label.hidden=id==null
    label.classList.toggle('blocked',!!reason)
    $('.reticle').classList.toggle('aimed',id!=null)
    if(id!=null) label.lastElementChild.textContent=(reason||'Copy')+' '+this.map.props[id].name.toLowerCase()
  }
  copy(x=innerWidth/2,y=innerHeight/2) {
    const prop=this.stage.props.aim(this.camera,this.local,{x:x/innerWidth*2-1,y:1-y/innerHeight*2})
    if(prop==null) return this.flash('Aim at a nearby prop','miss')
    if(prop===this.aimed && this.copyHint) return
    this.send({type:'copy',prop})
  }
  action(act,arg) {
    if(!this.active || (this.loading && act!=='inspect')) return
    const p=this.local
    if(act==='inspect') {
      const n=this.state.players.filter(p=>p.body).length
      if(!n) return
      this.focus=mod(this.focus+Number(arg),n)
      const player=this.focused()
      if(this.view==='results') this.placeCamera(player.body)
      $('#inspect-name').textContent=player.name
      const name=this.map.props[player.body.prop].name
      $('#inspect-score').textContent=this.view==='preview'?name:name+' · '+(player.found?'Caught by '+(this.find(player.found)?.name||'a seeker'):'Escaped!')
      return
    }
    if(act==='jump') { this.jump=true; return }
    if(act==='crouch' && this.roaming && p.prop==null) {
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
    const changing=this.state.phase==='seek' && canRelocate(this.state.rules.mode,this.me)
    if(act==='ready' && (changing || this.state.phase==='hide' && this.me.role==='hide')) {
      if(p.vy) return notify('Land before locking in.')
      if(p.prop==null && !this.me.ready) return notify('Copy a prop first. Aim at one and press F.')
      this.send({type:'ready',ready:!this.me.ready})
      if(!this.me.ready) sound('ready')
      return
    }
    if(this.frozen) {
      if(act==='chirp' && !this.me.found && this.now>=this.chirpAt) {
        this.send({type:'chirp'})
        this.chirpAt=this.now+chirpDelay
      }
      if(act==='watch') {
        if(this.fly) this.release()
        const ids=this.state.players.filter(q=>this.huntingPlayer(q)).map(q=>q.id)
        this.follow=ids[ids.indexOf(this.follow)+1] || null
        this.fly=null
        this.hud()
      }
      if(act==='fly') {
        if(this.fly) this.release()
        this.fly=this.fly?null:this.camera.position.clone()
        this.follow=null
        this.hud()
        if(this.fly) this.captureMouse()
      }
      return
    }
    if(this.view!=='move') return
    if(act==='copy') this.copy()
    if(p.prop==null) return
    if(act==='turn') this.send({type:'turn',dir:Number(arg)})
    if(act==='reset' && !changing) this.send({type:'reset'})
  }
  hud() {
    const {state,me,view}=this
    const count=state.players.filter(q=>q.body && !q.found && (state.rules.mode!=='echo' || q.id!==me.id)).length
    const seeking=view==='seek', warm=view==='warm', moveMode=view==='move', preview=view==='preview', ready=view==='locked'
    const changing=state.phase==='seek' && canRelocate(state.rules.mode,me)
    const label={seek:'Seek',warm:'Warm up',move:changing?'Evade':'Hide',locked:'Locked in',watch:me.found?'Caught':'Stay hidden',preview:'Sneak peek'}[view]
    const controls=this.mouseLook
    const latched=moveMode && this.local.wall
    const item=this.map.props[(moveMode || ready?this.local:me.body)?.prop]
    const short=touch||innerWidth<740
    const message=warm?'Photograph the floating target while hiders choose props.':
      moveMode?latched?'Climb or slide along the wall. Drop to let go.':item?'Find a spot and lock in.':touch?'Tap a nearby object to copy it.':'Aim at a nearby object and click or press F to copy it.':
      ready?'Waiting for the other hiders…':
      seeking?'Photograph the hidden props.':preview?'Remember the disguises!':
      this.follow?'Watching '+escape(this.find(this.follow)?.name||'a seeker'):this.fly?'Free camera':me.found?'Spectate until the round ends.':changing?'Stay still or unlock to move and copy another prop.':'Chirp to risk a clue for bonus points.'
    const hints=(latched?hotkey('Space','Climb')+hotkey('Ctrl','Descend')+hotkey('A D','Slide')+hotkey('Shift','Drop'):
      hotkey('WASD','Move')+hotkey('Mouse','Look')+hotkey('Space',moveMode?'Jump / cling':'Jump')+hotkey('Shift','Sprint')+(!item?hotkey('C',this.crouch?'Stand':'Crouch'):hotkey('Wheel','Zoom')))+'<span id="lock-hint"></span>'
    this.aimed=undefined
    this.stage.props.select(null)
    ui.innerHTML=`
      <div class="hud" data-view="${view}">
        <div class="hud-top">
          <div class="location"><span>${state.practice?'Practice':'Round '+state.round+' / '+state.total}</span><b id="location">${this.map.theme.name}</b></div>
          <div class="clock ${this.hunting?'coral':''}">${icon('Hourglass')}<span>${label}</span><b id="timer">–:––</b></div>
          <div class="hud-right">
            ${ready || moveMode || changing?`<button class="pill lock" data-act="ready">${icon(me.ready?'Footprints':'Check')}${me.ready?'Unlock':'Lock in'}${short?'':'<kbd>Enter</kbd>'}</button>`:''}
            ${state.phase==='seek'?`<div class="pill remaining">${icon('Eye')}<b>${count}</b><span>left</span></div>`:''}
            ${warm?`<div class="pill remaining">${icon('Camera')}<b id="warm-score">${this.warmScore}</b><span>practice</span></div>`:''}
            ${fullscreenButton()}
            ${panelButton('pause','Menu','Game menu')}
          </div>
        </div>
        <div id="objective" class="${preview || this.frozen || ready?'sticky':''}">${message}</div>
        ${this.hunting?`<div class="focus-mark"><i></i><i></i><i></i><i></i></div><div class="reticle">${icon('Crosshair')}</div><div id="flash"></div>`:''}
        <div id="reaction" hidden></div>
        ${controls && !touch?'<div id="capture" hidden>Click to look around</div>':''}
        <div id="direction" hidden>${icon('Navigation')}<span></span></div>
        <div id="callout" hidden>${icon('Bird')}Chirp!</div>
        ${moveMode?`<div class="reticle mark"></div><div id="copy-label" hidden>${touch?icon('Box'):'<kbd>F</kbd>'}<span></span></div>`:''}
        ${item && !this.hunting && !preview?`<div class="disguise">${icon('Box')} ${item.name}</div>`:''}
        ${preview?this.showcase():''}
        <div class="hud-bottom">
          <div class="quick">
            ${moveMode?`
              ${compact('copy','Box','Copy',short?'':'F')}
              ${compact('attach','Magnet',latched?'Drop':'Cling',short?'':'E')}
              ${!latched?(short?toolbar('camera','Eye','Change view'):compact('camera','Eye',this.third?'First person':'Third person','B')):''}
              ${item?`<div class="turns">${compact('turn:1','RotateCcw','',short?'':'Q')}${compact('turn:-1','RotateCw','',short?'':'R')}</div>
                ${changing?'':short?toolbar('reset','PersonStanding','Reset disguise'):compact('reset','PersonStanding','Reset','X')}`:''}
            `:''}
            ${this.hunting?`
              ${compact('snap','Camera','Snap',short?'':'F')}
              ${seeking?compact('ping','Radio','<span id="ping-text">Clue</span>',short?'':'R'):''}
              ${toolbar('zoom','ZoomIn','Toggle zoom')}
            `:''}
            ${this.frozen?`
              ${compact('watch','Eye',this.follow?'Next view':'Watch',short?'':'F')}
              ${compact('fly','Compass',this.fly?'Orbit':'Fly',short?'':'5')}
              ${me.found?'':compact('chirp','Bird','<span id="chirp-text">Chirp</span>',short?'':'H')}`:''}
          </div>
          ${controls && !touch?`<div class="keybar">${this.fly?'WASD to fly · Space up · C down<span id="lock-hint"></span>':hints}</div>`:
            !touch && !this.follow && !preview?'<div class="keybar">Right-drag to orbit · Wheel to zoom</div>':''}
        </div>
        ${touch && controls?'<div id="joystick"><i></i></div>'+panelButton('jump','MoveUp','Jump','jump'):''}
      </div>`
    this.canvas.style.cursor=controls?'crosshair':'grab'
    if(controls) this.mouseHint()
    if(preview) this.action('inspect','0')
    this.hudTime()
  }
  hudTime() {
    if(this.view==='results') return
    const seconds=Math.max(0,Math.ceil((this.state.ends-this.now)/1000))
    if(this.lastSecond!==seconds) {
      if(seconds<=5 && seconds>0) sound('tick')
      if(this.view==='preview' && this.lastSecond>=0 && seconds && !(seconds%2)) this.action('inspect','1')
      this.lastSecond=seconds
    }
    const timer=$('#timer')
    if(!timer) return
    const place=$('#location')
    const {x,z}=this.roaming?this.local:this.camera.position
    const name=this.map.areas.find(o=>x>=o.x0 && x<=o.x1 && z>=o.z0 && z<=o.z1)?.name||this.map.theme.name
    if(place && place.textContent!==name) place.textContent=name
    const label=timeText(seconds)
    if(timer.textContent!==label) timer.textContent=label
    timer.parentNode.classList.toggle('urgent',seconds<=10)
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
        const loc=position(body,sizeOf(this.map,body).h+.2).project(this.camera)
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
    this.stage.update(this.camera,time/1000)
    if(this.view==='move' && !this.loading && !modal.open && (this.aimed===undefined || time-this.lastAim>=40)) {
      this.lastAim=time
      this.aim()
    }
    if(this.animated.length) this.sparks(time)
    const frame=this.lighting.render(this.stage,this.camera)
    if(frame && this.hunting && !this.loading && this.zoom<1.85 && this.camera.aspect>1.3) {
      this.viewfinder??=makeViewfinder(this.lighting.mirror.hall.value)
      this.viewfinder(this.gl,this.camera.aspect,time/1000,this.actors.get(this.me.id).walk,this.zoom,time-this.captured,frame,this.now>=this.shotAt)
    }
    this.hudTime()
    this.raf=requestAnimationFrame(this.loop)
  }
}
