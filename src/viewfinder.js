import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// A small rangefinder in the seeker's hands. The display reuses the scene render.
export function makeViewfinder(env) {
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(40,1,.05,12)
  const key=new T.DirectionalLight('#fff0c7',2.55),rim=new T.DirectionalLight('#bddeff',1.72)
  key.position.set(1,5,2)
  rim.position.set(-5,.4,-3)
  const body=new T.Group()
  scene.add(body,key,rim,new T.HemisphereLight('#fff8e4','#4b3845',1.97))
  const metal=(color,reflectivity)=>new T.MeshPhongMaterial({color,specular:'#fff6e2',shininess:71,envMap:env,reflectivity,combine:T.MixOperation})
  const brass=metal('#d7a353',.39),chrome=metal('#d3cbba',.56),black=metal('#14161c',.09)
  const teal=new T.MeshStandardMaterial({color:'#135450',roughness:.68})
  const ivory=new T.MeshStandardMaterial({color:'#fff4d9'})
  const red=metal('#e33822',.21)
  function add(shape,mat,x,y,z) {
    const mesh=new T.Mesh(shape,mat)
    mesh.position.set(x,y,z)
    body.add(mesh)
    return mesh
  }
  const box=(x,y,z,w,h,d,r,m)=>add(new RoundedBoxGeometry(w,h,d,2,r),m,x,y,z)
  const dial=(x,y,z,r,h,m)=>add(new T.CylinderGeometry(r,r,h,40),m,x,y,z)
  box(0,0,0,2.13,1.14,.66,.106,black)
  box(0,-.078,0,2.17,.862,.686,.078,teal)
  box(0,.433,0,2.191,.255,.702,.064,brass)
  box(0,.295,0,2.177,.027,.69,.012,chrome)
  box(0,-.534,0,2.165,.124,.689,.048,brass)
  // Optical finder, eyecup and hot shoe.
  box(-.213,.593,.003,.624,.29,.684,.076,black)
  box(-.213,.592,.36,.484,.293,.154,.064,black)
  box(-.213,.595,.445,.296,.166,.031,.023,chrome)
  box(-.213,.595,.466,.255,.143,.029,.022,metal('#072039',.51))
  box(-.212,.751,-.013,.401,.038,.397,.016,chrome)
  for(const s of [-1,1]) box(-.212+s*.157,.78,-.014,.102,.056,.397,.01,black)
  for(const [x,r] of [[-.784,.203],[.421,.186]]) {
    dial(x,.571,0,r+.01,.06,black)
    const knob=dial(x,.65,0,r,.122,chrome)
    const v=knob.geometry.attributes.position
    for(let i=0;i<v.count;i++) {
      const k=i%41%2===0?1:.944
      v.setXYZ(i,v.getX(i)*k,v.getY(i),v.getZ(i)*k)
    }
    dial(x,.715,0,r-.021,.022,black)
    dial(x,.729,0,r*.39,.013,brass)
    box(x,.727,r*.7,.022,.021,r*.29,.005,ivory)
  }
  dial(.826,.59,-.068,.143,.071,chrome)
  const shutter=dial(.826,.643,-.068,.108,.053,red)
  for(const [z,r,h,m] of [[-.39,.524,.27,black],[-.54,.428,.12,brass],[-.745,.456,.33,black],[-.932,.454,.033,chrome]]) dial(0,-.036,z,r,h,m).rotation.x=Math.PI/2
  for(const x of [-.89,.9]) box(x,.442,.344,.157,.068,.025,.02,black)
  box(-.133,-.092,.369,1.337,.811,.136,.047,black)
  box(-.133,-.092,.434,1.233,.733,.025,.016,brass)
  const uniforms={view:{value:null},aspect:{value:1},flash:{value:0}}
  add(new T.PlaneGeometry(1.191,.687),new T.ShaderMaterial({
    uniforms,
    vertexShader:`
      varying vec2 uv0;
      void main(){ uv0=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:`
      varying vec2 uv0;
      uniform sampler2D view;
      uniform float aspect,flash;
      void main(){
        vec2 p=uv0-.5;
        vec3 c=texture2D(view,p*vec2(1.19/aspect,.69)+.5).rgb*.8+.018;
        vec2 corner=abs(p*vec2(1.73,1.));
        if(max(corner.x,corner.y)<.124 && max(corner.x,corner.y)>.104 && min(corner.x,corner.y)>.056) c=vec3(.31,1.,.52);
        if(distance(p*vec2(1.73,1.),vec2(-.711,.361))<.037) c=vec3(1.,.14,.05);
        gl_FragColor=vec4(mix(c,vec3(1.),flash),1.);
        #include <colorspace_fragment>
      }`
  }),-.133,-.092,.453)
  const signal=new T.MeshBasicMaterial()
  for(const [x,y,r,m,z=.362] of [[.66,.111,.068,signal],[.66,-.147,.133,black],[.66,-.147,.081,chrome,.397],[-.914,.103,.071,black],[-.914,-.091,.071,black]]) {
    dial(x,y,z,r,.056,m).rotation.x=Math.PI/2
  }
  add(new T.CapsuleGeometry(.193,.67,8,24),ivory,1.066,-.201,.179).rotation.z=-.29
  add(new T.CapsuleGeometry(.131,.397,8,24),ivory,.912,-.136,.446).rotation.z=-.39
  return (gl,aspect,time,walk,zoom,elapsed,frame,ready)=>{
    const press=Math.max(0,1-elapsed/210)**2
    shutter.position.y=.643-press*.047
    signal.color.set(ready?'#4dffc6':'#ff8b38')
    uniforms.view.value=frame
    uniforms.aspect.value=aspect
    uniforms.flash.value=press
    camera.aspect=aspect
    camera.updateProjectionMatrix()
    body.position.set(aspect*1.72+Math.sin(time*5.7)*walk*.045,
      -2.125-1.27*(zoom-1)+Math.sin(time*1.9)*.009+Math.cos(time*11.4)*walk*.035+press*.073,-7.65)
    body.rotation.set(.044+press*.074,-.299,-.095+Math.sin(time*5.7)*walk*.016)
    gl.autoClear=false
    gl.clearDepth()
    gl.render(scene,camera)
    gl.autoClear=true
  }
}
