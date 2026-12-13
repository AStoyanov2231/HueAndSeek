import * as T from 'three'
import { makeProps } from './props.js'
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
  print:['prints',[1.24,1.24,1.24],.081,46],
  mosaic:['marble',[1.66,1.69,1.83],.42,63],
  spine:['spines',[2.46,2.88,2.86],.24,51],
  canvas:['artwork',[1.23,1.23,1.23],.062,39],
  rug:['rug',[1.66,1.61,1.7],.047,29],
  silk:['linen',[3.32,2.48,1.9],.135,24],
  bottle:[null,'#ffffff',.72,91],
  enamel:[null,'#ffffff',.088,49],
  foliage:[null,'#ffffff',.035,23],
  petal:[null,'#ffffff',.07,29],
  vinyl:[null,'#ffffff',.73,92],
  tile:['marble',[1.21,1.47,1.67],.35,67],
  iron:[null,'#254741',.17,64],
  water:[null,'#89e9f8',.8,94],
  leaf:[null,'#ffffff',.11,27],
}

// One material per surface across the entire level.
function material(name,texture,lamps,sunlit,mirror) {
  if(name==='glass') return new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true,color:new T.Color(1.13,1.25,1.34)})
  if(name==='light' || name==='neon') return new T.MeshBasicMaterial({side:T.DoubleSide,color:name==='light'?new T.Color(2.85,1.81,.68):new T.Color(1.75,1.9,2.1)})
  const [,tint,shine,gloss]=surfaces[name]
  const color=Array.isArray(tint) ? new T.Color(...tint) : new T.Color(tint)
  const exposure={print:.456,spine:.44,crystal:.32,vinyl:.25,enamel:.22,paper:.31,claret:.24,canvas:.48,check:.43,marble:.20,ivory:.24,walnut:.265,panel:.22}
  color.multiplyScalar((exposure[name]??.285)/.24*(sunlit?name==='tile'?1.46:2.31:1))
  const mat=new T.MeshBasicMaterial({color,map:texture,vertexColors:true,side:T.DoubleSide})
  mat.customProgramCacheKey=()=>name+lamps.length
  mat.onBeforeCompile=shader=>{
    shader.uniforms.lamps={value:lamps}
    shader.uniforms.spec={value:new T.Vector2(shine,gloss)}
    Object.assign(shader.uniforms,mirror)
    const varying='varying vec2 pattern; varying vec3 surface, axis;\n'
    shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      pattern=uv;
      surface=(modelMatrix*vec4(position,1.)).xyz;
      axis=mat3(modelMatrix)*normal;
    `)
    shader.fragmentShader=varying+`
      uniform vec4 lamps[${lamps.length}];
      uniform vec2 spec;
      uniform float seconds;
      uniform bool mirrorPass, showFloor;
      uniform sampler2D floorMap;
      uniform samplerCube hall;
      uniform mat4 floorMatrix;
    `+shader.fragmentShader
      .replace('#include <opaque_fragment>',`
        if(mirrorPass && surface.y<.048) discard;
        vec3 N=normalize(axis);
        vec3 V=normalize(cameraPosition-surface);
        ${name==='check'?`
          vec2 uv=surface.xz*2.4;
          vec2 cell=abs(fract(uv)-.5);
          float seam=max(cell.x,cell.y);
          float fade=smoothstep(.15,.55,max(fwidth(uv.x),fwidth(uv.y)));
          outgoingLight*=mix(mix(.048,1.,mod(floor(uv.x)+floor(uv.y),2.)),.524,fade);
          outgoingLight*=1.-.39*smoothstep(.479,.5,seam)*(1.-fade);
        `:''}
        ${name==='mosaic'?`
          vec2 tile=vec2(dot(surface,vec3(abs(N.z),0.,abs(N.x)))+surface.x*abs(N.y),dot(surface,vec3(0.,1.,abs(N.y))))*2.15;
          vec2 corner=abs(fract(tile)-.5);
          float diamond=corner.x+corner.y;
          float aa=clamp(fwidth(diamond),.002,.08);
          vec3 enamel=mix(vec3(.032,.169,.177),vec3(.913,.526,.115),smoothstep(.831-aa,.831+aa,diamond));
          enamel*=1.-.76*smoothstep(.89-aa,.89+aa,diamond);
          outgoingLight*=mix(vec3(1.),enamel,smoothstep(.732-aa,.732+aa,diamond));
          outgoingLight*=1.-.44*(1.-smoothstep(.007,.012+aa,min(abs(.728-diamond),.5-max(corner.x,corner.y))));
        `:''}
        ${name==='parquet'?`
          vec2 uv=surface.xz*vec2(4.5,.75);
          uv.y+=floor(uv.x)*.42;
          vec2 cell=abs(fract(uv)-.5);
          outgoingLight*=.79+.29*fract(sin(dot(floor(uv),vec2(8.43,91.74)))*4571.);
          outgoingLight*=1.-.53*smoothstep(.476,.5,max(cell.x,cell.y));
        `:''}
        ${name==='foliage' || name==='leaf'?`
          float rib=abs(pattern.x-.5);
          float vein=abs(fract(7.5*pattern.y-4.*rib)-.5);
          float detail=1.-smoothstep(.02,.09,fwidth(rib));
          outgoingLight*=.84+.4*pattern.y+detail*(.29*exp(-rib*72.)+.18*exp(-vein*9.));
          outgoingLight*=vec3(1.12,1.,.85);
        `:''}
        ${name==='water'?`
          if(surface.y<.64){
            vec2 p=surface.xz;
            vec2 swell=sin(p*vec2(8.,13.)+seconds*vec2(1.7,-2.1));
            vec2 waves=cos(mat2(21.,-15.,18.,22.)*p+swell+seconds*1.6);
            float detail=1.-smoothstep(.013,.09,length(fwidth(p)));
            N=normalize(vec3(.039*(swell+waves*detail),1.).xzy);
            outgoingLight*=vec3(.54,.87,.96)*(.84+.19*pow(abs(waves.x*waves.y),3.)*detail);
          }else{
            float flow=surface.y*25.+seconds*24.+dot(surface.xz,vec2(23.,17.));
            float glint=pow(.5+.5*sin(flow),5.)*(1.-smoothstep(.45,2.,fwidth(flow)));
            outgoingLight=mix(outgoingLight,vec3(.56,.88,1.),.29)+.48*glint;
          }
        `:''}
        ${['panel','walnut','parquet','leather','tile','marble','check','mosaic'].includes(name)?`
          float grain=dot(outgoingLight,vec3(.23,.66,.11));
          vec3 dx=dFdx(surface),dy=dFdy(surface);
          vec3 slope=dx*dFdx(grain)/(dot(dx,dx)+.00003)+dy*dFdy(grain)/(dot(dy,dy)+.00003);
          N=normalize(N-clamp(slope*.018,vec3(-.045),vec3(.045)));
        `:''}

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
          vec3 metal=${name==='silver' || name==='crystal'?'vec3(1.,.94,.83)':'vec3(1.,.65,.22)'};
          vec3 env=textureCube(hall,R,${name==='brass'?'1.45':'.72'}).rgb;
          outgoingLight*=.73;
          gloss+=spec.x*metal*(env*(.92+.83*edge)+.24*pow(abs(R.y),9.)+.026);
        `:['vinyl','bottle','lacquer','iron','water'].includes(name)?`
          vec3 env=textureCube(hall,R,1.34).rgb;
          gloss+=env*(.099+.39*edge);
        `:''}
        outgoingLight=outgoingLight*vec3(.93,1.,1.16)+gloss;
        ${['marble','check','mosaic','onyx','tile','parquet'].includes(name)?`
          if(showFloor && abs(surface.y)<.06 && N.y>.83) {
            vec4 r=floorMatrix*vec4(surface,1.);
            vec2 uvR=r.xy/r.w*.5+.5+N.xz*.067;
            vec2 margin=min(uvR,1.-uvR);
            float fade=smoothstep(.002,.065,min(margin.x,margin.y))*step(.01,r.w);
            vec3 reflected=texture2D(floorMap,uvR,1.92).rgb;
            float polish=spec.x*(.192+.536*edge);
            outgoingLight=mix(outgoingLight,reflected,polish*fade);
          }
        `:''}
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
  if(!glints.length) return
  const mesh=new T.InstancedMesh(new T.PlaneGeometry(1,1),new T.ShaderMaterial({
    transparent:true,blending:T.AdditiveBlending,depthWrite:false,
    vertexShader:`
      varying vec3 hue;
      varying vec2 offset;
      void main(){
        hue=instanceColor;
        offset=position.xy*2.;
        vec4 mv=modelViewMatrix*instanceMatrix[3];
        mv.xy+=instanceMatrix[0].x*position.xy;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`
      varying vec3 hue;
      varying vec2 offset;
      void main(){
        float r=length(offset);
        float brightness=.61*exp(-7.3*r)+.13*exp(-4.3*r*r);
        gl_FragColor=vec4(hue,brightness*smoothstep(0.,.26,1.-r));
        #include <colorspace_fragment>
      }`
  }),glints.length)
  const transform=new T.Matrix4()
  glints.forEach(([x,y,z,size,color],i)=>{
    mesh.setMatrixAt(i,transform.makeScale(size*3.48,1,1).setPosition(x,y,z))
    mesh.setColorAt(i,new T.Color(color))
  })
  mesh.frustumCulled=false
  scene.add(mesh)
}

function plaques(group,signs) {
  const materials=new Map()
  for(const [x,y,z,angle,text,width] of signs) {
    if(!materials.has(text)) {
      const c=document.createElement('canvas')
      c.width=768; c.height=88
      const ctx=c.getContext('2d')
      ctx.fillStyle='#192c30'
      ctx.fillRect(0,0,c.width,c.height)
      ctx.strokeStyle='#e2b568'
      ctx.lineWidth=4
      ctx.strokeRect(4,4,c.width-8,c.height-8)
      ctx.fillStyle='#ffe3a3'
      ctx.font='bold 54px Georgia, serif'
      ctx.textAlign='center'
      ctx.letterSpacing='5px'
      ctx.fillText(text.toUpperCase(),384,63,711)
      const map=new T.CanvasTexture(c)
      map.colorSpace=T.SRGBColorSpace
      map.anisotropy=4
      materials.set(text,new T.MeshBasicMaterial({map}))
    }
    const mesh=new T.Mesh(new T.PlaneGeometry(width,Math.min(.31,width*.116)),materials.get(text))
    mesh.rotation.y=angle
    mesh.position.set(x,y,z)
    group.add(mesh)
  }
}

const sector=(x,z)=>z < -12 ? 1 : z>12 ? 3 : x < -12 ? 2 : x>12 ? 4 : 0

// Clip the visible horizontal span at each open doorway. Wings behind solid walls
// cost no draw calls. near-plane crossings fall back to the full span.
function visibility(map,groups) {
  const doors=map.doors.map(([a,b,x,z,w,d])=>{
    const box=new T.Box3(new T.Vector3(x-w/2-.16,-.32,z-d/2-.16),new T.Vector3(x+w/2+.16,3.55,z+d/2+.16))
    const corners=[]
    for(const y of [0,3.42]) for(const k of [-.5,.5]) corners.push(new T.Vector3(x+k*w,y,z+k*d))
    return {a,b,box,corners}
  })
  const frustum=new T.Frustum(),matrix=new T.Matrix4(),v=new T.Vector4()
  return camera=>{
    if(!groups[1]) return
    const {x,y,z}=camera.position
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(matrix)
    for(const g of groups) g.visible=false
    if(y>14) return
    function visit(id,left,right,path) {
      groups[id].visible=true
      path|=1<<id
      for(const {a,b,box,corners} of doors) {
        const to=a===id?b:b===id?a:-1
        if(to<0 || (path & 1<<to) || !frustum.intersectsBox(box)) continue
        let min=1,max=-1
        for(const c of corners) {
          v.set(c.x,c.y,c.z,1).applyMatrix4(matrix)
          if(v.w<.15) { min=-1;max=1;break }
          min=Math.min(min,v.x/v.w)
          max=Math.max(max,v.x/v.w)
        }
        min=Math.max(min-.032,left)
        max=Math.min(max+.032,right)
        if(min<max) visit(to,min,max,path)
      }
    }
    visit(sector(x,z),-1,1,0)
  }
}

export function makeInterior(map,mirror) {
  const scene=new T.Scene()
  scene.background=new T.Color('#292033')
  if(map.theme.id==='orangery') daylight(scene)
  const key=new T.DirectionalLight('#fff0d6',1.45)
  key.position.set(-5,9,3)
  scene.add(new T.HemisphereLight('#fff4e3','#ad9295',2.28),key)
  const props=scene.userData.props=makeProps(map,scene)
  const groups=[]
  const textures={}
  const files=['wood','marble','leather','paper','artwork','prints','linen','rug','spines']
  if(map.theme.id==='orangery') files.push('plaster')
  const images=files.map(async file=>{
    const tex=await image.loadAsync(file+'.webp')
    tex.flipY=false
    tex.colorSpace=T.SRGBColorSpace
    tex.wrapS=tex.wrapT=T.RepeatWrapping
    tex.anisotropy=8
    textures[file]=tex
  })
  const ready=Promise.all([models.loadAsync(map.theme.id+'.glb'),...images]).then(([asset])=>{
    for(const group of asset.scene.children) {
      const i=group.name.startsWith('Wing')?Number(group.name.at(-1))+1:0
      groups[i]=group
      const lamps=map.lights.filter(([x,y,z])=>sector(x,z)===i).sort((a,b)=>b[3]-a[3]).slice(0,10)
        .map(([x,y,z,p])=>new T.Vector4(x,y,z,p/54))
      group.traverse(mesh=>{
        if(!mesh.isMesh) return
        const name=mesh.material.name
        mesh.material.dispose()
        mesh.material=material(name,textures[surfaces[name]?.[0]]||null,lamps,map.theme.id==='orangery',mirror)
        mesh.geometry.computeBoundingBox()
        props.index(mesh)
      })
    }
    const used=new Set()
    asset.scene.traverse(mesh=>{ if(mesh.material?.map) used.add(mesh.material.map) })
    for(const tex of Object.values(textures)) if(!used.has(tex)) tex.dispose()
    scene.add(asset.scene)
    scene.userData.interior=asset.scene
    plaques(asset.scene,map.signs)
    lampGlow(scene,map.glints)
  })
  return {scene,props,ready,update:visibility(map,groups)}
}

function radialTexture(size,fill) {
  const c=document.createElement('canvas')
  c.width=c.height=size
  fill(c.getContext('2d'),size)
  const texture=new T.CanvasTexture(c)
  texture.colorSpace=T.SRGBColorSpace
  return texture
}

export function shadowMaterial(opacity=.38) {
  const map=radialTexture(64,ctx=>{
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
  root.userData.props?.dispose()
  const resources=new Set()
  root.traverse(o=>{
    if(o.isInstancedMesh || o.isPoints) o.dispose?.()
    if(o.geometry) resources.add(o.geometry)
    if(o.material) { resources.add(o.material); if(o.material.map) resources.add(o.material.map) }
    if(o.shadow) o.shadow.dispose()
  })
  for(const r of resources) r.dispose()
}
