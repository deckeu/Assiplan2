// Firefox on Android decodes video in the graphics chip, and copying such a frame to a canvas gives an empty picture.
// WebGL can read it, so when a video's own picture is empty it takes that route instead.
const checked = new WeakMap(); // video -> true when it can be drawn directly
const test = new OffscreenCanvas(16, 16).getContext('2d', { willReadFrequently: true });
let bridge;

function openBridge() {
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl', { antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, 'attribute vec2 a; varying vec2 u; void main() { u = vec2(a.x, -a.y) * .5 + .5; gl_Position = vec4(a, 0, 1); }'],
    [gl.FRAGMENT_SHADER, 'precision mediump float; varying vec2 u; uniform sampler2D t; void main() { gl_FragColor = texture2D(t, u); }']]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, 'a'); gl.linkProgram(program); gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  canvas.addEventListener('webglcontextlost', () => { bridge = undefined; });
  return { canvas, gl };
}
function isEmpty(video) {
  test.clearRect(0, 0, 16, 16); test.drawImage(video, 0, 0, 16, 16);
  const px = test.getImageData(0, 0, 16, 16).data;
  for (let i = 3; i < px.length; i += 4) if (px[i]) return false;
  return true;
}
// What to hand to drawImage for the current frame of this video. Use it straight away: the next call reuses it.
export function picture(video) {
  if (!checked.has(video)) checked.set(video, !isEmpty(video));
  if (checked.get(video)) return video;
  if (bridge === undefined) bridge = openBridge();
  if (!bridge) return video;
  const { canvas, gl } = bridge, w = video.videoWidth, h = video.videoHeight;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return canvas;
}
