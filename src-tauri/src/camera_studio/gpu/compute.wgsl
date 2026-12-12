struct Options {
    gains: vec4f,
    tone: vec4f,
    peak: vec4f,
    flags: vec4f,
}
@group(0) @binding(0) var input_image: texture_2d<f32>;
@group(0) @binding(1) var<uniform> opt: Options;
@group(0) @binding(2) var<storage, read_write> result: array<u32>;
@group(0) @binding(3) var<storage, read_write> hist: array<atomic<u32>, 768>;

fn color(p: vec2i) -> vec3f {
    let xy = clamp(p,vec2i(0),vec2i(textureDimensions(input_image))-1);
    let rgb = textureLoad(input_image,xy,0).rgb;
    if opt.flags.z == 0.0 { return round(rgb * 255.0); }
    let linear = select(pow((rgb+0.055)/1.055,vec3f(2.4)), rgb/12.92, rgb<=vec3f(0.04045)) * opt.gains.rgb;
    let luma = vec3f(0.2126,0.7152,0.0722);
    let l = max(0.0,dot(luma,linear));
    let mult = max(0.0,1.0+opt.tone.x*smoothstep(0.22,1.0,l)+opt.tone.y*(1.0-smoothstep(0.0,0.28,l)));
    let c = clamp(linear*mult,vec3f(0),vec3f(1));
    let srgb = select(1.055*pow(c,vec3f(1.0/2.4))-0.055,12.92*c,c<=vec3f(0.0031308));
    let adjusted = (srgb-0.5)*opt.tone.z+0.5;
    let lum = dot(adjusted,luma);
    return floor(clamp((lum+(adjusted-lum)*opt.tone.w)*255.0,vec3f(0),vec3f(255))+0.5);
}
fn lum(p: vec2i) -> f32 {
    return floor(dot(color(p),vec3f(77,150,29))/256.0);
}
@compute @workgroup_size(16,16)
fn inspect(@builtin(global_invocation_id) id: vec3u){
    let dims=textureDimensions(input_image);
    if any(id.xy >= dims) { return; }
    let p=vec2i(id.xy);
    var px=color(p);
    let step=max(1u,max(dims.x,dims.y)/512u);
    if opt.flags.x>0.0 && id.x%step==0u && id.y%step==0u {
        atomicAdd(&hist[u32(px.r)],1u);
        atomicAdd(&hist[256u+u32(px.g)],1u);
        atomicAdd(&hist[512u+u32(px.b)],1u);
    }
    if opt.flags.y>0.0 {
        if any(px>=vec3f(252)){ px=round(mix(px,vec3f(245,56,66),199.0/255.0)); }
        else if any(px<=vec3f(3)){ px=round(mix(px,vec3f(56,133,250),191.0/255.0)); }
    }
    if opt.peak.w>0.0 {
        let tl=lum(p+vec2i(-1,-1)); let tr=lum(p+vec2i(1,-1));
        let bl=lum(p+vec2i(-1,1)); let br=lum(p+vec2i(1,1));
        let dx=tr+br-tl-bl+2.0*(lum(p+vec2i(1,0))-lum(p-vec2i(1,0)));
        let dy=bl+br-tl-tr+2.0*(lum(p+vec2i(0,1))-lum(p-vec2i(0,1)));
        let a=floor(smoothstep(0.32,0.72,length(vec2f(dx,dy))/255.0)*235.0);
        px=round(mix(px,round(opt.peak.rgb*255.0),a/255.0));
    }
    result[id.y*dims.x+id.x]=pack4x8unorm(vec4f(px/255.0,1));
}

// The two blur passes are dispatched in order on the same queue.
@compute @workgroup_size(16,16)
fn blur(@builtin(global_invocation_id) id:vec3u) {
    let dims=textureDimensions(input_image);
    if any(id.xy >= dims) { return; }
    let sigma=opt.gains.w;
    let radius=i32(max(3.0,((sigma-0.8)/0.3+1.0)*2.0+1.0))/2;
    var total=0.0;
    var rgb=vec3f(0);
    for(var i=-radius;i<=radius;i++){
        let p=vec2i(id.xy)+i*vec2i(opt.gains.xy);
        {
            let weight=exp(-0.5*f32(i*i)/(sigma*sigma));
            rgb+=weight*textureLoad(input_image,clamp(p,vec2i(0),vec2i(dims)-1),0).rgb;
            total+=weight;
        }
    }
    result[id.y*u32(opt.tone.x)+id.x]=pack4x8unorm(vec4f(rgb/total,1));
}