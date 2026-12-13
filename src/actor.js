import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { colors } from './rules.js'

const ink='#152640', white='#ffffff'
const linear=Array.from({length:256},(_,i)=>new T.Color(i).b)
const rgb=c=>[parseInt(c.slice(1,3),16),parseInt(c.slice(3,5),16),parseInt(c.slice(5,7),16)]
const inverse=new T.Matrix4(), local=new T.Vector3()

// Each limb keeps a stable range of paint vertices, even when the pose changes.
function makeParts(tint) {
  const hide=tint==null, base=hide?'#fffdf3':colors[tint]
  const parts=[]
  let pieces=[], bytes=[]
  function add(geo,c,x,y,z,rx=0,ry=0,rz=0) {
    geo.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z)
    if(!geo.index) geo.setIndex(Array.from({length:geo.attributes.position.count},(_,i)=>i))
    pieces.push(geo)
    const [r,g,b]=rgb(c)
    for(let i=0;i<geo.attributes.position.count;i++) bytes.push(r,g,b)
  }
  function oval(c,x,y,z,w,h,d,n=16,rx=0,ry=0,rz=0) {
    add(new T.SphereGeometry(1,n,Math.ceil(n*.7)).scale(w,h,d),c,x,y,z,rx,ry,rz)
  }
  function tube(c,r,points,n=23) {
    const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)))
    add(new T.TubeGeometry(curve,n,r,10,false),c,0,0,0)
  }
  function finish() {
    const geo=mergeGeometries(pieces)
    geo.setAttribute('color',new T.BufferAttribute(new Float32Array(geo.attributes.position.count*3),3))
    parts.push(geo)
    pieces=[]
  }

  const porcelain='#faf8f3'
  const capsule=(r,h,segments,rows)=>new T.CapsuleGeometry(r,h,12,segments,rows)
  add(capsule(.192,.34,52,24).scale(1.075,1,.83),porcelain,0,0,0)
  if(!hide) {
    add(new T.TorusGeometry(.141,.042,10,31),base,0,.273,0,Math.PI/2)
    add(new RoundedBoxGeometry(.323,.209,.116,2,.027),ink,0,-.013,.177)
    add(new T.CylinderGeometry(.085,.089,.073,22),base,0,-.014,.259,Math.PI/2)
    add(new T.CylinderGeometry(.064,.066,.026,22),'#27416e',0,-.014,.3,Math.PI/2)
    oval(white,-.016,.005,.318,.016,.016,.009,8)
    for(const s of [-1,1]) tube(ink,.011,[[s*.113,.058,.193],[s*.14,.215,.126],[s*.124,.28,.01]])
  }
  finish()
  oval(hide?porcelain:'#191727',0,0,0,.176,.199,.18,58)
  if(!hide) {
    for(const s of [-1,1]) oval(white,s*.067,.023,.163,.016,.038,.016,10)
    tube(white,.008,[[-.079,-.04,.158],[-.046,-.076,.164],[0,-.082,.166],[.055,-.067,.162],[.086,-.031,.154]])
  }
  finish()
  for(let i=0;i<2;i++) {
    add(capsule(.092,.461,32,28),porcelain,0,-.231,0)
    finish()
    add(capsule(.101,.548,36,32),porcelain,0,-.274,0)
    finish()
  }
  return {parts,bytes:new Uint8Array(bytes)}
}

let template
export class Actor {
  constructor(tint) {
    this.root=new T.Group()
    const hide=tint==null
    const model=hide ? (template??=makeParts(tint)) : makeParts(tint)
    this.base=model.bytes
    this.bytes=this.base.slice()
    this.mat=new T.MeshLambertMaterial({vertexColors:true})
    // The dropper samples a lit pixel. Keep just enough shading to show the curved silhouette.
    this.mix={value:1}
    this.finish=new T.Vector2(0,.72)
    this.mat.onBeforeCompile=shader=>{
      shader.uniforms.paintLight=this.mix
      shader.uniforms.finish={value:this.finish}
      shader.fragmentShader='uniform float paintLight; uniform vec2 finish;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
        vec3 V=normalize(vViewPosition);
        float gloss=1.-finish.y;
        float metal=finish.x;
        vec3 R=reflect(-V,normal);
        float spot=pow(max(0.,dot(R,normalize(vec3(-.6,.81,.54)))),mix(7.,132.,gloss));
        float edge=pow(1.-clamp(dot(normal,V),0.,1.),3.);
        outgoingLight=mix(diffuseColor.rgb,outgoingLight,paintLight);
        outgoingLight*=1.-metal*.4;
        outgoingLight+=mix(vec3(1.,.945,.84),diffuseColor.rgb,metal)*
          (gloss*gloss*(spot+.18*edge)+metal*(.56*pow(abs(R.y),7.)+.39*edge));
        #include <opaque_fragment>`)
    }
    this.parts=model.parts.map(g=>{
      const mesh=new T.Mesh(hide?g.clone():g,this.mat)
      this.root.add(mesh)
      return mesh
    })
    this.draw(false)
    this.pose(0)
  }
  draw(painted=this.bytes.some((b,i)=>b!==this.base[i])) {
    this.mix.value=painted?.28:1
    let i=0
    for(const mesh of this.parts) {
      const col=mesh.geometry.attributes.color
      for(let j=0;j<col.array.length;j++,i++) col.array[j]=linear[this.bytes[i]]
      col.needsUpdate=true
    }
  }
  encode() {
    let raw=''
    for(let i=0;i<this.bytes.length;i+=16000) raw+=String.fromCharCode(...this.bytes.subarray(i,i+16000))
    return btoa(raw)
  }
  decode(data,finish) {
    if(data.length!==this.bytes.length/3*4) return
    if(finish) this.finish.fromArray(finish)
    const raw=atob(data)
    for(let i=0;i<raw.length;i++) this.bytes[i]=raw.charCodeAt(i)
    this.draw()
  }
  fill(c,pattern=false) {
    const [r,g,b]=rgb(c)
    for(let i=0;i<this.bytes.length;i+=3) {
      const f=pattern ? .77+.23*Math.sin(Math.floor(i/111)*.35)**2 : 1
      this.bytes[i]=r*f; this.bytes[i+1]=g*f; this.bytes[i+2]=b*f
    }
    this.draw()
  }
  paint(point,radius,c) {
    const color=c && rgb(c)
    let offset=0
    for(const mesh of this.parts) {
      const pos=mesh.geometry.attributes.position
      local.copy(point).applyMatrix4(inverse.copy(mesh.matrixWorld).invert())
      const bounds=mesh.geometry.boundingSphere
      if(!bounds || bounds.center.distanceTo(local)<bounds.radius+radius) {
        const col=mesh.geometry.attributes.color
        const a=pos.array
        for(let i=0;i<a.length;i+=3) {
          const dist=(a[i]-local.x)**2+(a[i+1]-local.y)**2+(a[i+2]-local.z)**2
          if(dist>radius*radius) continue
          const weight=Math.min(1,4*(1-dist/(radius*radius)))
          for(let k=0;k<3;k++) {
            const value=color?color[k]:this.base[offset+i+k]
            const j=offset+i+k
            this.bytes[j]=Math.round(this.bytes[j]+weight*(value-this.bytes[j]))
            col.array[i+k]=linear[this.bytes[j]]
          }
        }
        col.needsUpdate=true
      }
      offset+=pos.count*3
    }
    this.mix.value=.28
  }
  pose(index,t=0,walk=0,air=false) {
    const [body,head]=this.parts
    const sit=index===1, prone=index===2 || index===5, star=index===3, curl=index===4, flop=index===5
    const stride=air?.61:Math.sin(t*11.3)*walk
    const lift=air?.055:Math.abs(stride)*.047
    const y=prone?.166:sit?.399:curl?.341:star?.836:.937+lift
    body.position.set(0,y,0)
    body.rotation.x=prone?(flop?-1:1)*Math.PI/2:curl?.719:sit?-.073:walk*.11
    head.position.set(0,prone?.202:curl?.707:y+.504,prone?(flop?-.501:.501):curl?.321:0)
    head.rotation.set(prone?(flop?-1.35:1.41):curl?.543:0,flop?.74:0,0)
    for(let i=0;i<2;i++) {
      const s=i*2-1, arm=this.parts[2+2*i],leg=this.parts[3+2*i]
      arm.position.set(s*.23,prone?.106:curl?.487:y+.188,prone?(flop?-.209:.209):curl?.12:0)
      arm.rotation.set(prone?(flop?1.57:-1.57):curl?-1.072:sit?-.92:s*stride*.77,0,
        s*(prone?(flop?1.86:.33):star?2.16:curl?-.23:air?1.2:.142))
      leg.position.set(s*.104,prone?.103:sit?.139:curl?.202:y-.286,prone?(flop?.245:-.245):curl?-.073:0)
      leg.rotation.set(prone?(flop?-1.57:1.57):sit?-1.509:curl?-1.371:-s*stride*.81,0,s*(prone?.344:star?.598:sit?.127:.015))
    }
  }
  dispose() {
    this.mat.dispose()
    for(const m of this.parts) m.geometry.dispose()
    this.root.removeFromParent()
  }
}
