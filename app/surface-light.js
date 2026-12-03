import { W, D, NX, NZ, CELL } from './snow.js';

const vertex = `#version 300 es
out vec2 screen;
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  screen=vec2(p.x,1.-p.y);gl_Position=vec4(p*2.-1.,0.,1.);
}`;
const fragment = `#version 300 es
precision highp float;
in vec2 screen;
out vec4 result;
uniform vec2 origin,extent,worldSize;
uniform float thin,edge,glass;
uniform sampler2D photo,relief,cement,material;
vec3 lightGrains(vec3 base,float value,float amount){
  vec3 lit=mix(2.*base*value,1.-2.*(1.-base)*(1.-value),step(.5,base));
  return mix(base,lit,amount);
}
void main(){
  vec2 xy=origin+screen*extent,uv=xy/worldSize;
  vec3 base=texture(photo,uv).rgb;
  float coarse=texture(relief,xy/75.).r;
  vec2 rotated=mat2(.857167,-.515038,.515038,.857167)*xy;
  base=lightGrains(base,coarse,.72);
  base=lightGrains(base,texture(relief,rotated/27.).r,.53);
  vec4 optics=texture(material,uv);
  float shift=(optics.g*255.-128.)*.01, tilt=optics.b*255.-128.;
  float shadow=optics.a;
  float facet=(texture(relief,xy/32.).r*255.-128.)/85.;
  float exposed=thin*smoothstep(0.,1.,(.125+facet*.023-optics.r*.64)/edge+.5);
  vec3 ground;
  if(glass>.5){
    ground=mix(texture(cement,uv).rgb,base,.09)*(1.-.12*shadow);
  }else{
    ground=texture(cement,xy/(2048./39.)).rgb;
  ground=mix(vec3(dot(ground,vec3(.22,.62,.16))),ground,.32);
  ground=(ground*.72+10./255.)*(.85+dot(base,vec3(255./4500.)))*(1.-.16*shadow);
  }
  float shade=tilt-shadow*13.+clamp(shift,-.62,.46)*mix(24.,14.,thin);
  vec3 surface=base+shade*vec3(1.,1.,.88)/255.+clamp(shift/.28,0.,1.)*facet*3./255.;
  result=vec4(mix(surface,ground,exposed),1.);
}`;

// The camera and field keep their own resolutions. Material textures store depth,
// displacement, slope and shadow; the fragment shader samples them per display pixel.
export class SurfaceLight {
  constructor(canvas, invalidate) {
    this.canvas = canvas;
    this.gl = this.canvas.getContext('webgl2', {
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      preserveDrawingBuffer: true,
    });
    this.ready = false;
    if (!this.gl) return;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ready = false;
      invalidate();
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.initialize();
      invalidate();
    });
    this.initialize();
  }
  initialize() {
    const gl = this.gl,
      program = gl.createProgram();
    this.layers = new WeakMap();
    this.surfaceTextures = null;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(Number(type));
      gl.shaderSource(shader, String(source));
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      this.ready = false;
      return;
    }
    gl.useProgram(program);
    this.program = program;
    const location = (name) => gl.getUniformLocation(program, name);
    this.origin = location('origin');
    this.extent = location('extent');
    this.thin = location('thin');
    this.glass = location('glass');
    this.edge = location('edge');
    gl.uniform2f(location('worldSize'), W, D);
    for (const [unit, name] of ['photo', 'relief', 'cement', 'material'].entries())
      gl.uniform1i(location(name), unit);
    this.ready = true;
  }
  picture(image, repeat) {
    const gl = this.gl,
      t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }
  draw(layer, rect, view, width, height, full) {
    const gl = this.gl;
    const resized = this.canvas.width !== width || this.canvas.height !== height;
    if (resized) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    if (!this.surfaceTextures)
      this.surfaceTextures = [
        this.picture(layer.materials.relief, true),
        this.picture(layer.materials.cement, true),
      ];
    let textures = this.layers.get(layer);
    const newSurface = !textures;
    if (newSurface) {
      const photo = this.picture(layer.photo, false),
        field = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, field);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, NX, NZ, 0, gl.RGBA, gl.UNSIGNED_BYTE, layer.optics);
      textures = [
        photo,
        this.surfaceTextures[0],
        layer.glass ? this.picture(layer.glass, false) : this.surfaceTextures[1],
        field,
      ];
      this.layers.set(layer, textures);
    } else if (rect) {
      gl.bindTexture(gl.TEXTURE_2D, textures[3]);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, NX);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        rect.l,
        rect.t,
        rect.r - rect.l + 1,
        rect.b - rect.t + 1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        layer.optics,
        (rect.t * NX + rect.l) * 4,
      );
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    }
    textures.forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
    });
    const a = view.pick(0, 0);
    gl.uniform2f(this.origin, a.x, a.z);
    gl.uniform2f(this.extent, view.width / view.scale, view.height / view.scale);
    gl.uniform1f(this.thin, Number(layer.snow.kind !== 'deep'));
    gl.uniform1f(this.glass, Number(!!layer.glass));
    gl.uniform1f(this.edge, Math.min(0.145, 0.105 + ((10 * view.width) / (width * view.scale)) * 0.04));
    // Keep the previous surface in the visible buffer. Expand the changed
    // region by a texel for bilinear filtering before rounding to device pixels.
    if (rect && !full) {
      const sx = (view.scale * width) / view.width,
        sy = (view.scale * height) / view.height;
      const l = Math.max(0, Math.floor(((rect.l - 1) * CELL - a.x) * sx));
      const r = Math.min(width, Math.ceil(((rect.r + 2) * CELL - a.x) * sx));
      const t = Math.max(0, Math.floor(((rect.t - 1) * CELL - a.z) * sy));
      const b = Math.min(height, Math.ceil(((rect.b + 2) * CELL - a.z) * sy));
      if (r <= l || b <= t) return;
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(l, height - b, r - l, b - t);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    if (newSurface || resized) {
      // A context can report success and still return an uncompositable frame.
      // The surface shader always writes opaque pixels, including the glass.
      const sample = new Uint8Array(4);
      gl.readPixels(width >> 1, height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
      if (sample[3] !== 255 || !(sample[0] || sample[1] || sample[2])) this.ready = false;
    }
  }
}
