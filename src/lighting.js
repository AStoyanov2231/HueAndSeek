import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Depth and colour come from one scene render. Sample contact shadows at half resolution,
// then filter them against full-resolution depth so fine silhouettes stay sharp.
function pass(uniforms,fragment) {
  return new FullScreenQuad(new T.ShaderMaterial({
    depthTest:false,depthWrite:false,uniforms,
    vertexShader:`
      varying vec2 uv0;
      void main(){ uv0=uv; gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader:`
      varying vec2 uv0;
      uniform sampler2D frame,depthTex,effects;
      uniform vec2 pixel,range,invProjection;
      float distanceAt(vec2 uv) {
        float depth=texture2D(depthTex,uv).r;
        return range.x/(1.-depth*(1.-range.x/range.y));
      }
      vec3 viewPoint(vec2 uv) { return vec3((2.*uv-1.)*invProjection,-1.)*distanceAt(uv); }
      `+fragment
  }))
}

export function makeLighting(gl) {
  const support=gl.extensions.has('EXT_color_buffer_float')
  const target=new T.WebGLRenderTarget(1,1,{
    type:support?T.HalfFloatType:T.UnsignedByteType,depthTexture:new T.DepthTexture(1,1),samples:2
  })
  const half=new T.WebGLRenderTarget(1,1,{depthBuffer:false})
  const uniforms={
    frame:{value:target.texture},depthTex:{value:target.depthTexture},effects:{value:null},
    pixel:{value:new T.Vector2()},range:{value:new T.Vector2()},invProjection:{value:new T.Vector2()}
  }
  const gather=pass(uniforms,`
    void main(){
      vec2 uv=uv0+pixel*.5;
      vec3 p=viewPoint(uv);
      vec3 left=p-viewPoint(uv-vec2(pixel.x,0.));
      vec3 right=viewPoint(uv+vec2(pixel.x,0.))-p;
      vec3 up=viewPoint(uv+vec2(0.,pixel.y))-p;
      vec3 down=p-viewPoint(uv-vec2(0.,pixel.y));
      vec3 N=normalize(cross(abs(left.z)<abs(right.z)?left:right,abs(up.z)<abs(down.z)?up:down));
      float seed=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      vec2 dir=vec2(cos(seed*6.283),sin(seed*6.283));
      float radius=clamp(.24/(-p.z*invProjection.y*pixel.y),4.,63.);
      float occ=0.;
      vec3 glow=vec3(0.);
      for(int i=0;i<14;i++){
        float f=(float(i)+.25+seed*.5)/14.;
        vec2 tap=uv+dir*pixel*(1.15+f*f*radius);
        vec3 delta=viewPoint(tap)-p;
        float dd=dot(delta,delta)+.00003;
        float horizon=max(dot(N,delta)-max(.004,-p.z*.0014),0.);
        occ+=horizon*inversesqrt(dd)/(1.+dd*11.);
        vec3 c=texture2D(frame,uv0+dir*pixel*(1.+f*12.)).rgb;
        glow+=max(c-vec3(.75),vec3(0.));
        dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
      }
      gl_FragColor=vec4(glow/16.,1.-min(.56,occ*.173));
    }`)
  const composite=pass(uniforms,`
    void main(){
      float d=distanceAt(uv0);
      vec4 base=texture2D(effects,uv0);
      float ao=base.a,weights=1.;
      vec3 glow=base.rgb*2.;
      for(int i=0;i<8;i++){
        float angle=float(i)*.785398;
        vec2 axis=vec2(cos(angle),sin(angle))*pixel;
        vec2 uv=uv0+axis*2.7;
        float w=1./(1.+abs(d-distanceAt(uv))*(44./(1.+d*.21)));
        weights+=w;
        ao+=texture2D(effects,uv).a*w;
        glow+=texture2D(effects,uv0+axis*6.27).rgb;
      }
      vec3 c=texture2D(frame,uv0).rgb*(ao/weights);
      c+=glow*.028;
      // Preserve brightly lit linen and let hot bulbs roll off to cream.
      c=mix(c,.73+.27*(1.-exp(-max(c-.73,0.)*4.2)),step(vec3(.73),c));
      float l=dot(c,vec3(.2126,.7152,.0722));
      c=mix(vec3(l),c,1.055);
      c=pow(max(c,vec3(0.)),vec3(1.047));
      c+=vec3(.002,.003,.006)*exp(-l*23.);
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
    }`)
  const reflection=new T.WebGLRenderTarget(1,1,{
    generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,colorSpace:T.SRGBColorSpace
  })
  // Static environment lighting for the reflective trim and glossy surfaces.
  const probe=new T.WebGLCubeRenderTarget(192,{
    generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,colorSpace:T.SRGBColorSpace
  })
  const panorama=new T.CubeCamera(.05,70,probe)
  const mirror={
    floorMatrix:{value:new T.Matrix4()},floorMap:{value:null},showFloor:{value:false},mirrorPass:{value:false},
    hall:{value:null},seconds:{value:0}
  }
  function prepare(scene) {
    mirror.hall.value=mirror.floorMap.value=null
    mirror.showFloor.value=false
    panorama.position.set(0,2.4,3.55)
    panorama.update(gl,scene.userData.interior.getObjectByName('Core'))
    mirror.hall.value=probe.texture
    cached=null
  }
  const reflected=new T.PerspectiveCamera(),look=new T.Vector3(),last=new T.Vector3()
  let quality,cached,cosine,refreshed=0
  function resize(w,h,q) {
    quality=support?q:'low'
    if(quality==='low') {
      mirror.showFloor.value=false
      mirror.floorMap.value=null
      target.dispose(); half.dispose(); reflection.dispose()
    } else {
      target.samples=quality==='high'?4:2
      target.setSize(w,h)
      half.setSize(Math.ceil(w/2),Math.ceil(h/2))
      const scale=quality==='high'?.46:.32
      reflection.setSize(Math.ceil(w*scale),Math.ceil(h*scale))
      uniforms.pixel.value.set(1/w,1/h)
    }
    cached=null
  }
  function reflect(stage,camera) {
    camera.getWorldDirection(look)
    const p=camera.position
    if(look.y>.59 || p.y>13) { mirror.showFloor.value=false; return }
    // A wider reflected frustum lets the floor reuse the prior image while the player turns.
    const reuse=cached===stage && Math.hypot(p.x-reflected.position.x,p.y+reflected.position.y,p.z-reflected.position.z)<(quality==='high'?.045:.26)
    const now=performance.now()
    if(!reuse || last.dot(look)<cosine || now-refreshed>(quality==='high'?66:160)) {
      refreshed=now
      cached=stage
      last.copy(look)
      cosine=Math.cos(camera.fov*.002)
      reflected.position.set(p.x,-p.y,p.z)
      reflected.lookAt(look.x+p.x,-look.y-p.y,look.z+p.z)
      reflected.aspect=camera.aspect
      reflected.fov=Math.min(camera.fov*1.35,145)
      reflected.near=.04
      reflected.far=camera.far
      reflected.updateProjectionMatrix()
      reflected.updateMatrixWorld()
      mirror.floorMatrix.value.multiplyMatrices(reflected.projectionMatrix,reflected.matrixWorldInverse)
      mirror.floorMap.value=null
      mirror.showFloor.value=false
      mirror.mirrorPass.value=true
      gl.setRenderTarget(reflection)
      gl.render(stage.scene,reflected)
      mirror.mirrorPass.value=false
      mirror.floorMap.value=reflection.texture
    }
    mirror.showFloor.value=true
  }
  function render(stage,camera) {
    mirror.seconds.value=performance.now()*.001
    if(quality==='low' || !stage.scene.userData.interior) {
      gl.render(stage.scene,camera)
      return
    }
    reflect(stage,camera)
    gl.setRenderTarget(target)
    gl.render(stage.scene,camera)
    uniforms.invProjection.value.set(1/camera.projectionMatrix.elements[0],1/camera.projectionMatrix.elements[5])
    uniforms.range.value.set(camera.near,camera.far)
    uniforms.effects.value=null
    gl.setRenderTarget(half)
    gather.render(gl)
    uniforms.effects.value=half.texture
    gl.setRenderTarget(null)
    composite.render(gl)
    return target.texture
  }
  return {mirror,resize,render,prepare}
}
