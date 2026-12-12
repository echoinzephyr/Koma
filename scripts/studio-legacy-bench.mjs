// Isolated renderer measurement. The pre-migration UI and its PNG round trip are excluded.
import { compileBaseline } from "./studio-reference.mjs";

export async function legacy(root) {
  const code = await compileBaseline(`
import { STUDIO_TEMPLATES, DEFAULT_STUDIO_STATE, FALLBACK_CAMERA_CATALOG, resolveCanvasDimensions } from "./cameraStudioLayout";
import { renderCameraStudioCanvas } from "./drawCameraStudio";
import { getBundledCameraBody } from "./studioCameraBody";
const api=window.__TAURI_INTERNALS__;
const assets=(await api.invoke("scan_folder",{path:${JSON.stringify(root + "/fixtures")},firstPage:"__CHANNEL__:"+api.transformCallback(()=>{})})).assets;
const body=new Image();
body.src="data:image/png;base64,"+BODY;
await body.decode();
const camera={...FALLBACK_CAMERA_CATALOG[0],id:"sony-a6700",displayName:"SONY α6700"};
const cameraBody={...getBundledCameraBody(camera.id),image:body,kind:"bundled"};
const photos=assets.map(a=>{
 const p=new Image();
 p.crossOrigin="anonymous";
 p.src="http://photoview.localhost/full/"+encodeURIComponent(a.id);
 return p;
});
await Promise.all(photos.map(p=>p.decode()));
const canvas=document.createElement("canvas");
canvas.style="position:fixed;left:0;top:0;height:80vh;z-index:9999";
document.body.appendChild(canvas);
const tick=()=>new Promise(r=>requestAnimationFrame(r));
const t=STUDIO_TEMPLATES[0];
const metrics={switch:[],drag:[],export:[]};
for(const key of Object.keys(metrics)){
 const edge=key==="export"?3200:1200;
 for(let i=0;i<30;i++){
    await tick();
    const start=performance.now();
    const index=key==="switch"?i%2:0;
    const state={...DEFAULT_STUDIO_STATE,templateId:t.id,orientation:"portrait",aspectPreset:t.defaultAspect,cameraId:camera.id,customSubtitle:"海边 · 夏日",photoZoom:1.3,photoOffsetX:key==="drag"?Math.sin(i/4)*.12:0};
    const dims=resolveCanvasDimensions(state.aspectPreset,state.orientation,6000,4000,edge);
    renderCameraStudioCanvas({canvas,...dims,photo:photos[index],asset:assets[index],camera,cameraBody,paletteColors:[],state});
    if(key==="export"){
       const blob=await new Promise(r=>canvas.toBlob(r,"image/jpeg",.94));
       if(!blob)throw Error("missing JPEG");
    }else{
       canvas.getContext("2d").getImageData(0,0,1,1);
       await tick();
    }
    metrics[key].push({elapsed:performance.now()-start});
 }
}
canvas.remove();
window.__benchmark=metrics;
`);
  return "(async()=>{" + code + "\nreturn window.__benchmark})()";
}
