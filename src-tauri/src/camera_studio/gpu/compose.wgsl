struct Params {
    dims: vec4f,
    area: vec4f,
    crop: vec4f,
    screen_crop: vec4f,
    paper: vec4f,
    effects: vec4f,
    ab: vec4f,
    cd: vec4f,
    mode: vec4f,
}
@group(0) @binding(0) var photo: texture_2d<f32>;
@group(0) @binding(1) var black: texture_2d<f32>;
@group(0) @binding(2) var white: texture_2d<f32>;
@group(0) @binding(3) var linear_sampler: sampler;
@group(0) @binding(4) var<uniform> args: Params;

@vertex fn vs(@builtin(vertex_index) idx:u32)->@builtin(position) vec4f {
    let pos=vec2f(f32((idx<<1u)&2u),f32(idx&2u));
    return vec4f(pos*2.0-1.0,0,1);
}

// Jump ahead in the same 160x160 LCG tile as the CPU renderer.
fn grain(p:vec2u)->f32{
    var n=(p.y%160u)*160u+(p.x%160u)+1u;
    var seed=133791u;
    var a=1664525u;
    var b=1013904223u;
    for(var i=0u;i<15u;i++){
        if (n&1u)!=0u {seed=seed*a+b;}
        b=b*(a+1u);
        a=a*a;
        n=n>>1u;
    }
    return f32(seed>>24u)/255.0;
}
fn sample_photo(pos:vec2f,crop:vec4f)->vec3f{
    let uv=select(pos,1.0-pos,args.mode.xy>vec2f(0));
    return textureSampleLevel(photo,linear_sampler,crop.xy+uv*crop.zw,0.0).rgb;
}
fn base(p:vec2f)->vec3f {
    let size=args.area.zw;
    let local=p-args.area.xy;
    let paper=round(255.0*mix(args.paper.rgb,vec3f(grain(vec2u(p))),args.paper.w))/255.0;
    let half_size=size*0.5;
    let dist=abs(local-half_size)-half_size;
    let r=args.effects.x;
    let small=min(size.x,size.y);
    let radius=dist+r;
    let sdf=select(max(dist.x,dist.y),length(radius)-r,all(radius>vec2f(0)));
    if all(dist<=vec2f(0)) && sdf<0.5 {
        let c=sample_photo(local/size,args.crop);
        var rgb=mix(paper,c,clamp(0.5-sdf,0.0,1.0));
        if sdf > -max(small*0.0014,1.0)*0.5 {
            let light=args.effects.z>0.0;
            rgb=mix(rgb,vec3f(select(1.0,0.0,light)),select(20.0,15.0,light)/255.0);
        }
        return rgb;
    }
    let strength=args.effects.y;
    if strength>0.0{
        let sigma=max(4.0,small*0.03*strength/40.0);
        let shift=max(3.0,small*0.018*strength/40.0);
        let delta=max(abs(local-half_size-vec2f(0,shift))-half_size,vec2f(0));
        let k=dot(delta,delta)/(2.0*sigma*sigma);
        let alpha=128.0*strength*0.01*select(0.45,0.24,args.effects.z>0.0);
        return paper*(1.0-floor(alpha*exp(-k))/255.0);
    }
    return paper;
}
fn det(a:vec2f,b:vec2f)->f32 {return a.x*b.y-a.y*b.x;}
fn screen_uv(p:vec2f)->vec2f {
    let a=args.ab.xy;
    let b=args.ab.zw-a;
    let d=args.cd.zw-a;
    let c=args.cd.xy-a-b-d;
    let delta=p-a;
    let cross=det(b,d);
    if abs(cross)<0.00001{return vec2f(-1);}
    var uv=vec2f(det(delta,d),det(b,delta))/cross;
    for(var i=0;i<4;i++){
        let offset=b*uv.x+d*uv.y+c*uv.x*uv.y-delta;
        let u=b+c*uv.y;
        let v=d+c*uv.x;
        uv-=vec2f(det(offset,v),det(u,offset))/det(u,v);
    }
    return uv;
}
@fragment fn fs(@builtin(position) pos:vec4f)->@location(0) vec4f {
    let coord=pos.xy/args.dims.zw;
    let p=select(coord*args.dims.xy,pos.xy,all(args.dims.xy==args.dims.zw));
    var rgb=base(p);
    if args.mode.z>0.0 {
        if args.mode.w>0.0 {
            let uv=screen_uv(p);
            if all(uv>=vec2f(0)) && all(uv<=vec2f(1)){rgb=sample_photo(uv,args.screen_crop);}
        }
        let low=textureSampleLevel(black,linear_sampler,coord,0.0).rgb;
        let high=textureSampleLevel(white,linear_sampler,coord,0.0).rgb;
        rgb=mix(low,high,rgb);
    }
    return vec4f(rgb,1);
}