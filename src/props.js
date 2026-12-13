import * as T from 'three'
import { canCopy } from './rules.js'

// Blender tags the triangles of one complete object with one number. Keep the
// static scene batched and share its attributes, UVs and lighting with the copies.
export function makeProps(map,scene) {
  const sources=map.props.map(({x,y,z,w,h,d})=>{
    const box=new T.Box3(new T.Vector3(x-w/2,y,z-d/2),new T.Vector3(x+w/2,y+h,z+d/2)).expandByScalar(.002)
    return {box,parts:[],model:null}
  })
  // Nearby triangles in a Draco mesh tend to stay together. Bounds for short runs
  // let the crosshair test the actual scenery without scanning the entire building.
  const chunks=[]
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),point=new T.Vector3()
  function index(mesh) {
    const {attributes,index}=mesh.geometry
    const {color:colors,position}=attributes
    const sections=new Map()
    let box
    for(let i=0;i<index.count;i+=3) {
      if(i%384===0) {
        box=new T.Box3()
        chunks.push({box,index,position,start:i,end:Math.min(i+384,index.count)})
      }
      const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2)
      box.expandByPoint(point.fromBufferAttribute(position,a))
      box.expandByPoint(point.fromBufferAttribute(position,b))
      box.expandByPoint(point.fromBufferAttribute(position,c))
      const id=Math.round((1-colors.getW(a))*1024)-1
      if(id<0) continue
      if(!sections.has(id)) sections.set(id,[])
      sections.get(id).push(a,b,c)
    }
    for(const [id,indices] of sections) sources[id].parts.push({mesh,indices})
  }
  function blocked(ray,far) {
    const limit=far*far
    for(const {box,index,position,start,end} of chunks) {
      if(!ray.intersectBox(box,point)) continue
      if(!box.containsPoint(ray.origin) && point.distanceToSquared(ray.origin)>limit) continue
      for(let i=start;i<end;i+=3) {
        a.fromBufferAttribute(position,index.getX(i))
        b.fromBufferAttribute(position,index.getX(i+1))
        c.fromBufferAttribute(position,index.getX(i+2))
        if(ray.intersectTriangle(a,b,c,false,point) && point.distanceToSquared(ray.origin)<limit) return true
      }
    }
    return false
  }
  function model(id) {
    const source=sources[id]
    if(source.model) return source.model
    const group=source.model=new T.Group()
    const {x,y,z}=map.props[id]
    group.position.set(x,y,z)
    for(const {mesh,indices} of source.parts) {
      const geo=new T.BufferGeometry()
      for(const [key,attr] of Object.entries(mesh.geometry.attributes)) geo.setAttribute(key,attr)
      geo.setIndex(indices)
      geo.boundingBox=source.box
      geo.boundingSphere=source.box.getBoundingSphere(new T.Sphere())
      const part=new T.Mesh(geo,mesh.material)
      part.position.set(-x,-y,-z)
      group.add(part)
    }
    group.updateMatrixWorld()
    return group
  }
  // Match the soft baked occlusion, including small contact points under chair and table legs.
  function floorShadow(id) {
    const source=sources[id]
    if(source.shadow) return source.shadow
    const {x,y,z,w,h,d}=map.props[id]
    const pad=Math.min(.48,.12+.25*Math.max(w,d))
    const width=w+2*pad,depth=d+2*pad
    const n=80,rgba=new Uint8Array(n*n*4)
    for(let i=0;i<n*n;i++) {
      const u=Math.max(0,Math.abs((i%n+.5)/n-.5)*width-w*.32)
      const v=Math.max(0,Math.abs((Math.floor(i/n)+.5)/n-.5)*depth-d*.32)
      rgba[4*i+3]=104*Math.exp(-2.2*(u*u+v*v)/(pad*pad))
    }
    const contacts=new Set()
    for(const {mesh,indices} of source.parts) {
      const pos=mesh.geometry.attributes.position
      for(const i of indices) {
        if(pos.getY(i)>y+Math.min(.07,h*.09)) continue
        const u=Math.round(((pos.getX(i)-x)/width+.5)*n)
        const v=Math.round(((z-pos.getZ(i))/depth+.5)*n)
        contacts.add(v*n+u)
      }
    }
    const radius=Math.min(.21,pad*.63)
    for(const k of contacts) {
      const u=k%n,v=Math.floor(k/n),rx=n*radius/width,ry=n*radius/depth
      for(let j=Math.ceil(v-ry);j<v+ry;j++) for(let i=Math.ceil(u-rx);i<u+rx;i++) {
        const a=4*(j*n+i)+3
        rgba[a]=Math.max(rgba[a],192*Math.exp(-3.1*(((i-u)/rx)**2+((j-v)/ry)**2)))
      }
    }
    const texture=new T.DataTexture(rgba,n,n)
    texture.magFilter=T.LinearFilter
    texture.minFilter=T.LinearMipmapLinearFilter
    texture.generateMipmaps=true
    texture.needsUpdate=true
    const material=new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false})
    return source.shadow={material,width,depth}
  }

  const highlight=new T.ShaderMaterial({
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2,
    uniforms:{accent:{value:new T.Color()}},
    side:T.DoubleSide,
    vertexShader:`
      varying float rim;
      void main(){
        vec4 mv=modelViewMatrix*vec4(position,1.);
        rim=pow(1.-min(1.,abs(dot(normalize(normalMatrix*normal),normalize(mv.xyz)))),1.5);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`
      varying float rim;
      uniform vec3 accent;
      void main(){
        gl_FragColor=vec4(accent,.17+rim*.78);
        #include <colorspace_fragment>
      }`
  })
  let focus=null,outline
  function select(id,unavailable=false) {
    highlight.uniforms.accent.value.setRGB(1,unavailable?.095:.72,.13)
    if(id===focus) return
    outline?.removeFromParent()
    focus=id
    if(id==null) return
    outline=model(id).clone()
    for(const mesh of outline.children) mesh.material=highlight
    scene.add(outline)
  }
  const ray=new T.Raycaster(),center=new T.Vector2()
  function aim(camera,player,point=center) {
    ray.setFromCamera(point,camera)
    let nearest=16,choice=null
    for(const prop of map.props) {
      if(!ray.ray.intersectsBox(sources[prop.id].box)) continue
      const hit=ray.intersectObject(model(prop.id),true)[0]
      if(hit && hit.distance<nearest) {
        nearest=hit.distance
        choice=prop.id
      }
    }
    if(choice==null || !canCopy(map,player,map.props[choice]) || blocked(ray.ray,nearest-.008)) return null
    return choice
  }
  function dispose() {
    highlight.dispose()
    for(const {model,shadow} of sources) {
      if(model) for(const m of model.children) m.geometry.dispose()
      if(shadow) { shadow.material.map.dispose(); shadow.material.dispose() }
    }
  }
  return {index,aim,blocked,select,dispose,floorShadow,copy:id=>model(id).clone()}
}
