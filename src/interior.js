import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'

const draco=new DRACOLoader().setDecoderPath('./').setWorkerLimit(3)
const models=new GLTFLoader().setDRACOLoader(draco)
const image=new T.TextureLoader()

// Diffuse irradiance is baked in Blender. Keep the highlights responsive as the player moves.
// [map, tint, specular gain, specular exponent]
const surfaces={
  walnut:['wood',[1.75,1.98,2.1],.12,57],
  panel:['wood',[2.82,3.55,3.45],.17,64],
  parquet:['wood',[3.19,3.7,3.8],.28,85],
  lacquer:[null,'#181315',.85,126],
  ivory:[null,'#efe5d6',.08,33],
  plaster:['plaster',[2.7,2.55,2.44],.03,34],
  velvet:['linen',[2.45,1.56,1.18],.035,15],
  linen:['linen',[3.23,2.46,1.99],.059,19],
  leather:['leather',[1.4,1.7,1.84],.3,64],
  paper:['paper',[.75,1.37,.78],.03,24],
  claret:['paper',[1.79,.33,.31],.032,22],
  teal:['paper',[.28,.97,2.69],.033,23],
  marble:['marble',[1.53,1.61,1.69],.42,61],
  check:['marble',[1.62,1.81,2.31],.4,73],
  onyx:[null,'#242029',.45,71],
  brass:[null,'#a26530',.59,48],
  gold:[null,'#ed9f31',1.05,85],
  silver:[null,'#9b9094',1.1,56],
  crystal:[null,'#ffecb7',1.8,31],
  canvas:['paintings',[1.23,1.23,1.23],.062,39],
  rug:['rug',[1.66,1.61,1.7],.047,29],
  silk:['linen',[3.32,2.48,1.9],.135,24],
  bottle:[null,'#ffffff',.72,91],
  paint:[null,'#ffffff',.088,49],
  foliage:[null,'#ffffff',.035,23],
  petal:[null,'#ffffff',.07,29],
  vinyl:[null,'#ffffff',.73,92],
  tile:['marble',[1.21,1.47,1.67],.35,67],
  iron:[null,'#254741',.17,64],
  water:[null,'#89e9f8',.8,94],
  leaf:[null,'#ffffff',.11,27],
}

// One material per surface across the entire level.
function material(name,texture,lamps,sunlit) {
  if(name==='glass') return new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true,color:new T.Color(1.13,1.25,1.34)})
  if(name==='light' || name==='neon') return new T.MeshBasicMaterial({side:T.DoubleSide,color:name==='light'?'#ffefbb':'#fcfdff'})
  const [,tint,shine,gloss]=surfaces[name]
  const color=Array.isArray(tint) ? new T.Color(...tint) : new T.Color(tint)
  const exposure={crystal:.32,vinyl:.25,paint:.22,paper:.31,claret:.24,canvas:.48,check:.43,marble:.20,ivory:.24,walnut:.265,panel:.22}
  color.multiplyScalar((exposure[name]??.285)/.24*(sunlit?name==='tile'?1.46:2.31:1))
  const mat=new T.MeshBasicMaterial({color,map:texture,vertexColors:true,side:T.DoubleSide})
  mat.customProgramCacheKey=()=>name+lamps.length
  mat.onBeforeCompile=shader=>{
    shader.uniforms.lamps={value:lamps}
    shader.uniforms.spec={value:new T.Vector2(shine,gloss)}
    const varying='varying vec3 surface, axis;\n'
    shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      surface=(modelMatrix*vec4(position,1.)).xyz;
      axis=mat3(modelMatrix)*normal;
    `)
    shader.fragmentShader=varying+`uniform vec4 lamps[${lamps.length}]; uniform vec2 spec;\n`+shader.fragmentShader
      .replace('#include <opaque_fragment>',`
        ${name==='check'?`
          vec2 uv=surface.xz*2.4;
          vec2 cell=abs(fract(uv)-.5);
          outgoingLight*=mix(.056,1.,mod(floor(uv.x)+floor(uv.y),2.));
          outgoingLight*=1.-.39*smoothstep(.479,.5,max(cell.x,cell.y));
        `:''}
        ${name==='parquet'?`
          vec2 uv=surface.xz*vec2(4.5,.75);
          uv.y+=floor(uv.x)*.42;
          vec2 cell=abs(fract(uv)-.5);
          outgoingLight*=.79+.29*fract(sin(dot(floor(uv),vec2(8.43,91.74)))*4571.);
          outgoingLight*=1.-.53*smoothstep(.476,.5,max(cell.x,cell.y));
        `:''}
        vec3 N=normalize(axis);
        vec3 V=normalize(cameraPosition-surface);
        vec3 R=reflect(-V,N);
        float highlights=0.;
        for(int i=0;i<${lamps.length};i++){
          vec3 toLamp=lamps[i].xyz-surface;
          float d2=max(dot(toLamp,toLamp),.001);
          float angle=clamp(dot(R,toLamp*inversesqrt(d2)),0.,1.);
          highlights+=lamps[i].w*pow(angle,spec.y)/(4.+d2);
        }
        float edge=pow(1.-min(abs(dot(N,V)),1.),4.);
        vec3 gloss=vec3(1.,.844,.63)*spec.x*(highlights*(.72+edge)+edge*.13);
        ${['brass','gold','crystal','silver'].includes(name)?`
        gloss+=spec.x*vec3(1.,.68,.22)*(.45*pow(abs(R.y),9.)+.28*pow(abs(R.x),13.)+.032);
        `:''}
        outgoingLight=outgoingLight*vec3(.93,1.,1.16)+gloss;
        outgoingLight=outgoingLight/(1.+.23*outgoingLight);
        #include <opaque_fragment>
      `)
  }
  return mat
}

function daylight(scene) {
  const shell=new T.SphereGeometry(64,48,40)
  const colors=[]
  const dawn=new T.Color('#fff5cc'),sky=new T.Color('#70bdef')
  for(let i=0;i<shell.attributes.position.count;i++) {
    colors.push(...dawn.clone().lerp(sky,T.MathUtils.smoothstep(shell.attributes.position.getY(i),-9,43)).toArray())
  }
  shell.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  scene.add(new T.Mesh(shell,new T.MeshBasicMaterial({vertexColors:true,side:T.BackSide,fog:false})))
  scene.fog=new T.Fog('#fff3da',18,45)
}

function lampGlow(scene,glints) {
  const c=document.createElement('canvas')
  c.width=c.height=128
  const ctx=c.getContext('2d')
  const g=ctx.createRadialGradient(64,64,0,64,64,64)
  for(const [k,v] of [[0,1],[.08,.61],[.23,.29],[.58,.084],[1,0]]) g.addColorStop(k,'rgba(255,255,255,'+v+')')
  ctx.fillStyle=g
  ctx.fillRect(0,0,128,128)
  const map=new T.CanvasTexture(c)
  const sprites=new T.Group()
  for(const [x,y,z,size,color] of glints) {
    const m=new T.SpriteMaterial({map,color,blending:T.AdditiveBlending,transparent:true,opacity:.84,depthWrite:false})
    const s=new T.Sprite(m)
    s.scale.setScalar(size*3.35)
    s.position.set(x,y,z)
    sprites.add(s)
  }
  scene.add(sprites)
}

export function makeInterior(map) {
  const scene=new T.Scene()
  scene.background=new T.Color('#292033')
  if(map.theme.id==='orangery') daylight(scene)
  const key=new T.DirectionalLight('#fff0d6',1.45)
  key.position.set(-5,9,3)
  scene.add(new T.HemisphereLight('#fff4e3','#ad9295',2.28),key)
  const lamps=map.lights.filter(p=>p[3]>160).sort((a,b)=>b[3]-a[3]).slice(0,13)
    .map(([x,y,z,p])=>new T.Vector4(x,y,z,p/54))
  const textures={}
  const files=map.theme.id==='orangery'?['wood','marble','plaster','paintings','linen']:['wood','marble','leather','paper','paintings','linen','rug']
  const images=files.map(async file=>{
    const tex=await image.loadAsync(file+'.webp')
    tex.flipY=false
    tex.colorSpace=T.SRGBColorSpace
    tex.wrapS=tex.wrapT=T.RepeatWrapping
    tex.anisotropy=8
    textures[file]=tex
  })
  const ready=Promise.all([models.loadAsync(map.theme.id+'.glb'),...images]).then(([asset])=>{
    asset.scene.traverse(mesh=>{
      if(!mesh.isMesh) return
      const name=mesh.material.name
      mesh.material.dispose()
      mesh.material=material(name,textures[surfaces[name]?.[0]]||null,lamps,map.theme.id==='orangery')
    })
    scene.add(asset.scene)
    scene.userData.interior=asset.scene
    lampGlow(scene,map.glints)
  })
  return {scene,ready,update(){}}
}

function paintTexture(size,paint) {
  const c=document.createElement('canvas')
  c.width=c.height=size
  paint(c.getContext('2d'),size)
  const texture=new T.CanvasTexture(c)
  texture.colorSpace=T.SRGBColorSpace
  return texture
}

export function shadowMaterial(opacity=.38) {
  const map=paintTexture(64,ctx=>{
    const g=ctx.createRadialGradient(32,32,1,32,32,32)
    g.addColorStop(0,'#000')
    g.addColorStop(.55,'rgba(0,0,0,.62)')
    g.addColorStop(1,'rgba(0,0,0,0)')
    ctx.fillStyle=g
    ctx.fillRect(0,0,64,64)
  })
  return new T.MeshBasicMaterial({map,transparent:true,opacity,depthWrite:false})
}

export function disposeTree(root) {
  const resources=new Set()
  root.traverse(o=>{
    if(o.isInstancedMesh || o.isPoints) o.dispose?.()
    if(o.geometry) resources.add(o.geometry)
    if(o.material) { resources.add(o.material); if(o.material.map) resources.add(o.material.map) }
    if(o.shadow) o.shadow.dispose()
  })
  for(const r of resources) r.dispose()
}
