// Sunny skin lift: warm subsurface terminator, sand/sky bounce and a soft
// camera-front fill so eye sockets, nose shadow and jaw never go dead-dark.
export function enhanceSunnySkin(mat,strength=1){
  const prev=mat.onBeforeCompile;
  mat.onBeforeCompile=(shader,renderer)=>{
    if(prev)prev(shader,renderer);
    shader.uniforms.uSunnyStrength={value:strength};
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 vSunnyNormal;varying vec3 vSunnyPos;')
      .replace('#include <worldpos_vertex>','#include <worldpos_vertex>\nvSunnyPos=(modelMatrix*vec4(transformed,1.0)).xyz;vSunnyNormal=normalize(mat3(modelMatrix)*objectNormal);');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nuniform float uSunnyStrength;varying vec3 vSunnyNormal;varying vec3 vSunnyPos;')
      .replace('#include <dithering_fragment>',`
        vec3 _sn=normalize(vSunnyNormal);
        vec3 _sv=normalize(cameraPosition-vSunnyPos);
        float _snd=dot(_sn,normalize(vec3(.45,.75,.65)));
        float _sshadow=1.0-clamp(_snd*.5+.5,0.,1.);
        float _sterm=pow(max(1e-4,clamp(1.0-abs(_snd+.05),0.,1.)),1.9);
        gl_FragColor.rgb+=vec3(.91,.45,.32)*_sterm*.10*uSunnyStrength;
        vec3 _sbounce=vec3(.24,.15,.095)*clamp(-_sn.y*.55+.55,0.,1.)+vec3(.14,.15,.17)*clamp(_sn.y*.5+.5,0.,1.);
        gl_FragColor.rgb+=_sbounce*(.24+.44*_sshadow)*uSunnyStrength;
        gl_FragColor.rgb+=vec3(.085,.062,.048)*clamp(dot(_sn,_sv),0.,1.)*(.4+.6*_sshadow)*uSunnyStrength;
        #include <dithering_fragment>`);
  };
  const prevKey=mat.customProgramCacheKey?mat.customProgramCacheKey.bind(mat):null;
  mat.customProgramCacheKey=()=> (prevKey?prevKey():'')+'sunny-skin-'+strength;
  mat.needsUpdate=true;
  return mat;
}
