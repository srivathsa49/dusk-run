"use strict";

const ROAD_HALF = TRAIL.wide.half;
const VIEW_HEIGHT = 540;
const NEAR_PLANE = 12;
const TAU = Math.PI * 2;
const STONE = ["#7d8280", "#505b60", "#454d55", "#a5a29a"];
const DARK_STONE = ["#545e62", "#3d464e", "#303943", "#727b78"];
const BRASS = ["#c49362", "#866443", "#564b3d", "#e6bd87"];
const WOOD = ["#705a43", "#574737", "#414033", "#9a8060"];
const SPRUCE_CROP = [151, 6, 693, 1510];
const MOUNTAIN_GOAT_CROP = [203, 13, 1082, 995];

function sceneImage(filename) {
  const image = new Image();
  image.src = `assets/${filename}`;
  return image;
}

function imageReady(image) {
  return image.complete && image.naturalWidth > 0;
}

class DuskScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.touchDisplay = window.matchMedia("(any-pointer: coarse)");
    this.frameAverage = 1 / 60;
    this.lowDetail = false;
    this.compact = false;
    this.cameraRig = new TrailCamera();
    this.hikerMotion = new HikerMotion();
    this.softMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.panorama = sceneImage("mountain-panorama.png");
    this.materialAtlas = sceneImage("mountain-materials.png");
    this.hikerSheet = sceneImage("hiker-poses.png");
    this.hikerActions = sceneImage("hiker-actions.png");
    this.pineImage = sceneImage("spruce.png");
    this.goatImage = sceneImage("mountain-goat.png");
    this.materials = {};
    this.materialAtlas.addEventListener("load", () => {
      const names = ["dirt", "rock", "scree", "wood"];
      const w = Math.floor(this.materialAtlas.naturalWidth / 2);
      const h = Math.floor(this.materialAtlas.naturalHeight / 2);
      for (const [index, name] of names.entries()) {
        const tile = document.createElement("canvas");
        tile.width = tile.height = 256;
        tile.getContext("2d").drawImage(this.materialAtlas, index % 2 * w + 5, Math.floor(index / 2) * h + 5,
          w - 10, h - 10, 0, 0, tile.width, tile.height);
        this.materials[name] = tile;
      }
    });
    this.pineImage.addEventListener("load", () => {
      const tile = document.createElement("canvas");
      tile.width = 146;
      tile.height = 320;
      tile.getContext("2d").drawImage(this.pineImage, ...SPRUCE_CROP, 0, 0, tile.width, tile.height);
      this.compactPine = tile;
    });
  }

  reset() {
    this.cameraRig.reset();
  }

  sampleFrame(elapsed) {
    if (!this.compact || elapsed <= 0 || elapsed > .15) return;
    this.frameAverage += (elapsed - this.frameAverage) * .055;
    if (this.frameAverage > .038) this.lowDetail = true;
    else if (this.frameAverage < .024) this.lowDetail = false;
  }

  draw(state, dt = 0) {
    const bounds = this.canvas.getBoundingClientRect();
    if (bounds.height < 1 || bounds.width < 1) return;
    this.compact = this.touchDisplay.matches && bounds.width < 1100;
    const resolution = !this.compact ? 1.7 : this.lowDetail ? .88 : 1.15;
    const density = Math.min(window.devicePixelRatio || 1, resolution);
    const pixelWidth = Math.round(bounds.width * density);
    const pixelHeight = Math.round(bounds.height * density);
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
    const scale = pixelHeight / VIEW_HEIGHT;
    this.width = pixelWidth / scale;
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);

    const segment = state.segments[state.current];
    const along = state.progress - segment.start;
    const runner = trailPose(state, state.progress, state.lateral);
    const wide = this.width >= 660;
    const staged = state.mode !== "running" && state.mode !== "dawn";
    const viewCenter = staged ? (wide ? .66 : .69) : .5;
    const view = this.cameraRig.follow(state, dt, this.softMotion, this.compact);
    const { yaw, pitch, roll } = view;
    this.eye = view.eye;
    const baseFocal = this.compact && !wide
      ? Math.max(238, Math.min(370, this.width * .77))
      : Math.max(370, Math.min(481, 383 + (this.width - 440) * .128));
    this.camera = {
      x: view.x, z: view.z, y: view.y,
      sin: Math.sin(yaw), cos: Math.cos(yaw), pitchSin: Math.sin(pitch), pitchCos: Math.cos(pitch),
      rollSin: Math.sin(roll), rollCos: Math.cos(roll), pitch, roll,
      centerX: this.width * viewCenter, centerY: blendValue(237, 246, view.eye),
      focal: baseFocal * blendValue(1, .91, view.eye) * (1 - Math.abs(roll)*.49 - view.preview * .14)
    };
    this.floor = [];
    this.models = [];
    this.sky(yaw, state.progress);

    for (const visible of state.segments) {
      if (visible.start > state.progress + 3850 || visible.start + visible.length < state.progress - 470) continue;
      this.road(visible, state.progress);
      this.landmarks(visible, state.progress);
      if (visible.encounter) this.encounter(visible, visible.encounter);
      if (visible.index === state.campSite?.segment) this.drawCamp(this.frameAt(visible, state.campSite.along, 103), state);
      for (const obstacle of visible.obstacles) {
        if (this.isNearby(visible, obstacle.at, state.progress)) {
          this.obstacle(this.frameAt(visible, obstacle.at, obstacle.lane * LANE_GAP), obstacle.type);
        }
      }
      for (const coin of visible.coins) {
        if (!coin.taken && this.isNearby(visible, coin.at, state.progress)) {
          this.coin(this.frameAt(visible, coin.at, coin.lane * LANE_GAP), coin.height, state.elapsed * 4.7 + coin.at * .007);
        }
      }
    }
    this.runner(runner, state);
    this.paint(this.floor);
    this.paint(this.models);
    const light = trailNight(Math.max(state.progress, state.distance * 52), state.dayStart);
    this.lighting(light, trailPose(state, state.progress + Math.min(405, segment.length - along), 0), !staged);

    if (staged) {
      const veil = this.ctx.createLinearGradient(0, 0, this.width * (wide ? .67 : .94), 0);
      veil.addColorStop(0, "#131a24ef");
      veil.addColorStop(.56, wide ? "#131a2499" : "#131a246e");
      veil.addColorStop(1, "#131a2400");
      this.fill(0, 0, this.width, VIEW_HEIGHT, veil);
    }
    if (state.flash > 0) {
      const glow = this.ctx.createRadialGradient(this.camera.centerX, 393, 40, this.camera.centerX, 393, 166);
      glow.addColorStop(0, `rgba(255, 204, 113, ${state.flash * .75})`);
      glow.addColorStop(1, "#ffcc7100");
      this.fill(0, 0, this.width, VIEW_HEIGHT, glow);
    }
  }

  isNearby(segment, at, progress) {
    const delta = segment.start + at - progress;
    return delta > -245 && delta < 3000;
  }

  noise(index, salt) {
    const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453;
    return value - Math.floor(value);
  }

  fill(x, y, width, height, color) {
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x, y, width, height);
  }

  shape(points, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let index = 1; index < points.length; index += 1) ctx.lineTo(points[index][0], points[index][1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  lighting(night, trailAhead, moving) {
    const ctx = this.ctx;
    if (night > 0) {
      ctx.save();
      ctx.globalCompositeOperation = "multiply";
      const tint = `rgb(${255-Math.round(night*126)}, ${255-Math.round(night*113)}, ${255-Math.round(night*86)})`;
      if (moving && night > .26) {
        const ground = this.project(this.cameraSpace(trailAhead, [0, 0, 0]));
        const centerX = Math.max(this.width * .21, Math.min(this.width * .79, ground[0]));
        const centerY = Math.max(207, Math.min(319, ground[1]));
        const strength = Math.round(88 * (night - .26));
        ctx.translate(centerX, centerY);
        ctx.scale(1, .69);
        const beam = ctx.createRadialGradient(0, 0, 15, 0, 0, 175);
        beam.addColorStop(0, `rgb(${255-Math.round(night*126)+strength}, ${255-Math.round(night*113)+strength}, ${255-Math.round(night*86)+strength})`);
        beam.addColorStop(.48, `rgb(${255-Math.round(night*126)+Math.round(strength*.58)}, ${255-Math.round(night*113)+Math.round(strength*.58)}, ${255-Math.round(night*86)+Math.round(strength*.58)})`);
        beam.addColorStop(1, tint);
        this.fill(-this.width*2, -VIEW_HEIGHT*2, this.width*4, VIEW_HEIGHT*4, beam);
      } else {
        this.fill(0, 0, this.width, VIEW_HEIGHT, tint);
      }
      ctx.restore();
    }
    const shade = ctx.createRadialGradient(this.camera.centerX, 304, 100, this.camera.centerX, 304, Math.max(440, this.width * .65));
    shade.addColorStop(0, "#141b2600");
    shade.addColorStop(.72, "#10182323");
    shade.addColorStop(1, "#0d152067");
    this.fill(0, 0, this.width, VIEW_HEIGHT, shade);
  }

  sky(yaw, progress) {
    const ctx = this.ctx;
    const width = this.width;
    if (imageReady(this.panorama)) {
      const ratio = this.panorama.naturalWidth / this.panorama.naturalHeight;
      const photoWidth = Math.max(width * 1.38, ratio * 785);
      const photoHeight = photoWidth / ratio;
      const pan = Math.sin(yaw) * Math.min(107, (photoWidth - width) * .44);
      const horizon = 183 - (this.camera.pitch - .247) * this.camera.focal * .54;
      ctx.save();
      ctx.translate(width / 2, VIEW_HEIGHT / 2);
      ctx.rotate(this.camera.roll);
      ctx.drawImage(this.panorama, -photoWidth*.5 + pan, horizon-photoHeight*.39-VIEW_HEIGHT*.5, photoWidth, photoHeight);
      ctx.restore();
      const haze = ctx.createLinearGradient(0, 131, 0, 425);
      haze.addColorStop(0, "#8696a000");
      haze.addColorStop(.42, "#90a2ae37");
      haze.addColorStop(1, "#50677500");
      this.fill(0, 131, width, 294, haze);
      return;
    }
    const sky = ctx.createLinearGradient(0, 0, 0, 438);
    sky.addColorStop(0, "#192432");
    sky.addColorStop(.22, "#39465a");
    sky.addColorStop(.43, "#80737c");
    sky.addColorStop(.58, "#c29280");
    sky.addColorStop(.83, "#516170");
    sky.addColorStop(1, "#323e49");
    this.fill(0, 0, width, VIEW_HEIGHT, sky);

    const sunX = width * .38 - Math.sin(yaw * .76) * width * .18;
    const sunY = 162;
    const glow = ctx.createRadialGradient(sunX, sunY, 13, sunX, sunY, 291);
    glow.addColorStop(0, "#efaf87b5");
    glow.addColorStop(.45, "#de9a7770");
    glow.addColorStop(1, "#de9a7700");
    this.fill(0, 0, width, 420, glow);
    for (let index = 0; index < 23; index += 1) {
      const x = this.noise(index, 51) * width;
      const y = this.noise(index, 32) * 92;
      this.fill(x, y, 1.4, 1.4, "#f3e9d47f");
    }
    for (let index = 0; index < 16; index += 1) {
      const x = this.noise(index, 63) * width - 80;
      const y = this.noise(index, 72) * 146;
      const length = 140 + this.noise(index, 15) * 395;
      const depth = 5 + this.noise(index, 95) * 35;
      const drift = (yaw * 14 + progress * .002) % 45;
      this.shape([[x-drift,y], [x+length*.31-drift,y-depth*.56], [x+length*.76-drift,y-depth*.28],
        [x+length-drift,y+4], [x+length*.53-drift,y+depth], [x+length*.28-drift,y+depth*.79]], y < 73 ? "#26324167" : "#4b4c5a60");
    }
    this.skyline(yaw, 91, 225, 67, "#747985", "#949098", 3);
    this.skyline(yaw, 166, 279, 121, "#52606f", "#687381", 7);
    this.skyline(yaw, 173, 325, 162, "#3d4a57", "#56616a", 23);
    const mist = ctx.createLinearGradient(0, 188, 0, 374);
    mist.addColorStop(0, "#a6a8a300");
    mist.addColorStop(.59, "#a4b3be40");
    mist.addColorStop(1, "#a4b3be07");
    this.fill(0, 188, width, 195, mist);
    this.skyline(yaw, 217, 392, 141, "#303d49", "#43545c", 67);
    const bottom = ctx.createLinearGradient(0, 252, 0, 540);
    bottom.addColorStop(0, "#34445100");
    bottom.addColorStop(1, "#101b267d");
    this.fill(0, 240, width, 300, bottom);
  }

  skyline(yaw, spacing, base, height, color, light, salt) {
    const offset = yaw * spacing * .48;
    const points = [[-spacing*3, VIEW_HEIGHT]];
    for (let index = -3; index < this.width / spacing + 4; index += 1) {
      const x = index * spacing + offset;
      const peak = base - (this.noise(index, salt)*.65 + .35) * height;
      points.push([x, base + this.noise(index, salt+1)*21], [x+spacing*.26, peak+32],
        [x+spacing*.47, peak], [x+spacing*.64, peak+21], [x+spacing*.78, peak+27]);
    }
    points.push([this.width+spacing*3, VIEW_HEIGHT]);
    this.shape(points, color);
    for (let index = 1; index + 4 < points.length; index += 5) {
      const [x, y] = points[index + 2];
      this.shape([points[index], points[index + 1], points[index + 2],
        [x-spacing*.024, y+height*.36], [x-spacing*.24, y+height*.73]], light);
    }
  }

  frameAt(segment, along, across = 0) {
    const sin = Math.sin(segment.angle);
    const cos = Math.cos(segment.angle);
    return {
      x: segment.origin[0] + along * sin + across * cos,
      z: segment.origin[1] + along * cos - across * sin,
      y: trailHeight(segment, along),
      sin, cos
    };
  }

  cameraSpace(frame, [x,y,z,u,v]) {
    const camera = this.camera;
    const dx = frame.x + x*frame.cos + z*frame.sin - camera.x;
    const dz = frame.z + z*frame.cos - x*frame.sin - camera.z;
    const height = frame.y + y - camera.y;
    const forward = dx*camera.sin + dz*camera.cos;
    const horizontal = dx*camera.cos - dz*camera.sin;
    const vertical = height*camera.pitchCos + forward*camera.pitchSin;
    return [horizontal*camera.rollCos + vertical*camera.rollSin, vertical*camera.rollCos - horizontal*camera.rollSin,
      forward*camera.pitchCos - height*camera.pitchSin, u || 0, v || 0];
  }

  project([x,y,z,u,v]) {
    const camera = this.camera;
    return [camera.centerX + x*camera.focal/z, camera.centerY - y*camera.focal/z, u, v];
  }

  face(frame, coordinates, color, layer = this.models, bias = 0, material = null) {
    const points = coordinates.map(vertex => this.cameraSpace(frame, vertex));
    const clipped = [];
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      const aIn = a[2] >= NEAR_PLANE;
      const bIn = b[2] >= NEAR_PLANE;
      if (aIn) clipped.push(a);
      if (aIn !== bIn) {
        const t = (NEAR_PLANE - a[2]) / (b[2] - a[2]);
        clipped.push([a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, NEAR_PLANE, a[3]+(b[3]-a[3])*t, a[4]+(b[4]-a[4])*t]);
      }
    }
    if (clipped.length < 3) return;
    const pixels = clipped.map(vertex => this.project(vertex));
    if (pixels.every(([x]) => x < 0) || pixels.every(([x]) => x > this.width)
      || pixels.every(([,y]) => y < 0) || pixels.every(([,y]) => y > VIEW_HEIGHT)) return;
    const depth = clipped.reduce((sum, point) => sum + point[2], 0) / clipped.length + bias;
    layer.push({ pixels, color, depth, material });
  }

  paint(layer) {
    layer.sort((first, second) => second.depth - first.depth);
    for (const surface of layer) {
      if (surface.sprite) {
        this.paintSprite(surface);
      } else {
        this.shape(surface.pixels, surface.color);
        const material = this.materials[surface.material];
        const textureLimit = !this.compact ? 2350 : this.lowDetail ? 650 : 1200;
        if (material && surface.depth < textureLimit) {
          // Fade to the base color before the cutoff to avoid visible texture pop-in.
          const detail = this.compact ? 1 - easeBetween(textureLimit * .64, textureLimit, surface.depth) : 1;
          this.ctx.globalAlpha = (.87 - Math.max(0, surface.depth - 550) / 3050) * detail;
          for (let index = 1; index < surface.pixels.length - 1; index += 1) {
            this.textureTriangle(material, surface.pixels[0], surface.pixels[index], surface.pixels[index + 1]);
          }
          this.ctx.globalAlpha = 1;
        }
      }
    }
  }

  billboard(frame, image, crop, bottom, height, options = {}) {
    const base = this.cameraSpace(frame, [0, bottom, 0]);
    if (base[2] < NEAR_PLANE) return;
    const top = this.cameraSpace(frame, [0, bottom + height, 0]);
    if (top[2] < NEAR_PLANE) return;
    const [x, y] = this.project(base);
    const size = y - this.project(top)[1];
    const width = size * crop[2] / crop[3] * (options.stretch || 1);
    if (size < 3 || x + width < 0 || x - width > this.width || y < 0 || y - size > VIEW_HEIGHT) return;
    this.models.push({ depth: base[2], sprite: { image, crop, x, y, size, width, ...options } });
  }

  paintSprite({ sprite }) {
    const { image, crop, x, y, size, width, flip, tilt, opacity } = sprite;
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    if (tilt) ctx.rotate(tilt);
    if (flip) ctx.scale(-1, 1);
    if (opacity !== undefined) ctx.globalAlpha = opacity;
    ctx.drawImage(image, ...crop, -width / 2, -size, width, size);
    ctx.restore();
  }

  textureTriangle(image, a, b, c) {
    const ctx = this.ctx;
    const du = b[2] - a[2];
    const dv = b[3] - a[3];
    const eu = c[2] - a[2];
    const ev = c[3] - a[3];
    const det = du*ev - dv*eu;
    if (Math.abs(det) < 1e-4) return;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const ex = c[0] - a[0];
    const ey = c[1] - a[1];
    const m11 = (dx*ev - ex*dv) / det;
    const m12 = (dy*ev - ey*dv) / det;
    const m21 = (ex*du - dx*eu) / det;
    const m22 = (ey*du - dy*eu) / det;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.closePath();
    ctx.clip();
    ctx.transform(m11/image.width, m12/image.width, m21/image.height, m22/image.height,
      a[0]-m11*a[2]-m21*a[3], a[1]-m12*a[2]-m22*a[3]);
    ctx.drawImage(image, 0, 0);
    ctx.restore();
  }

  slab(frame, left, right, near, far, y, color, bias = 0) {
    this.face(frame, [[left,y,near], [right,y,near], [right,y,far], [left,y,far]], color, this.floor, bias);
  }

  prism(frame, points, palette, material = null) {
    // Each outward-facing surface is drawn independently, with perspective and depth clipping.
    const faces = [[0,1,2,3], [5,4,7,6], [4,0,3,7], [1,5,6,2], [3,2,6,7], [4,5,1,0]];
    const colors = [palette[0], palette[1], palette[2], palette[1], palette[3], palette[2]];
    const camera = this.camera;
    const dx = camera.x - frame.x;
    const dz = camera.z - frame.z;
    const eye = [dx*frame.cos - dz*frame.sin, camera.y - frame.y, dx*frame.sin + dz*frame.cos];
    for (const [index, indices] of faces.entries()) {
      const face = indices.map(vertex => points[vertex]);
      const [a, b, c] = face;
      const u = b.map((value, axis) => value - a[axis]);
      const v = c.map((value, axis) => value - a[axis]);
      const normal = [u[2]*v[1]-u[1]*v[2], u[0]*v[2]-u[2]*v[0], u[1]*v[0]-u[0]*v[1]];
      if (normal.some(value => value !== 0) && normal.reduce((sum, value, axis) => sum + value * (eye[axis]-a[axis]), 0) > 0) {
        const textured = material ? face.map((point, i) => [...point, i === 1 || i === 2 ? 1 : 0, i < 2 ? 1 : 0]) : face;
        this.face(frame, textured, colors[index], this.models, 0, material);
      }
    }
  }

  box(frame, x, y, z, width, height, depth, color, material) {
    const [left, right] = [x-width/2, x+width/2];
    const [near, far] = [z-depth/2, z+depth/2];
    const top = y + height;
    this.prism(frame, [[left,y,near], [right,y,near], [right,top,near], [left,top,near],
      [left,y,far], [right,y,far], [right,top,far], [left,top,far]], color, material);
  }

  road(segment, progress) {
    const origin = this.frameAt(segment, 0);
    const min = segment.index === 0 ? -460 : ROAD_HALF;
    const max = segment.length - ROAD_HALF;
    const tile = 56;
    const first = Math.max(0, Math.floor((progress - segment.start - 480 - min) / tile));
    const last = Math.min(Math.ceil((max-min)/tile), Math.ceil((progress-segment.start+3500-min)/tile));
    for (let index = first; index < last; index += 1) {
      const near = min + index * tile;
      const far = Math.min(max, near + tile);
      const nearY = trailHeight(segment, near) - origin.y;
      const farY = trailHeight(segment, far) - origin.y;
      const nearHalf = trailHalf(segment, near);
      const farHalf = trailHalf(segment, far);
      const section = segment.sections[sectionIndex(segment, (near + far) / 2)];
      const slide = section.kind === "slope";
      const colors = slide ? ["#87736b", "#8f7a6f", "#826e67", "#83736c"] : ["#6b6964", "#6d6b64", "#686865", "#6f6d66"];
      const cutV = value => 1 - Math.abs(value % 8 - 4) / 4;
      const nearV = cutV(index);
      const farV = cutV(index + 1);
      const nearU = nearHalf / (ROAD_HALF * 2.14);
      const farU = farHalf / (ROAD_HALF * 2.14);
      this.face(origin, [[-nearHalf,nearY,near,.5-nearU,nearV], [nearHalf,nearY,near,.5+nearU,nearV],
        [farHalf,farY,far,.5+farU,farV], [-farHalf,farY,far,.5-farU,farV]], colors[index % colors.length],
      this.floor, 0, slide ? "scree" : "dirt");
      for (const side of [-1, 1]) {
        const edge = side * nearHalf;
        const farEdge = side * farHalf;
        const atJunction = (segment.index > 0 && near < 229) || (max-near < 145);
        const narrow = section.kind === "ledge";
        const shoulder = position => (atJunction || narrow ? 3 : side === -1 ? 8 : 25)
          + this.noise(position + segment.index * 31, side + 25) * (narrow ? 7 : 25);
        const nearOuter = edge + side * shoulder(index);
        const farOuter = farEdge + side * shoulder(index+1);
        const bank = side === -1 ? -13 : 9;
        this.face(origin, [[edge,nearY,near,.2,nearV], [farEdge,farY,far,.2,farV], [farOuter,farY+bank,far,.54,farV],
          [nearOuter,nearY+bank,near,.54,nearV]], slide ? "#786956" : "#5c6354", this.floor, 2, "scree");
        const cliffBase = side === -1 ? 114 : 74;
        this.face(origin, [[nearOuter,nearY+bank,near,.2,0], [farOuter,farY+bank,far,.58,0], [farOuter+side*cliffBase,farY-186,far,.69,1],
          [nearOuter+side*cliffBase,nearY-186,near,.27,1]], side === -1 ? "#414e56" : "#485052", this.floor, 7, "rock");
      }
      if (nearHalf > 106 && farHalf > 106 && index % 2 === 0) {
        for (const marker of [-LANE_GAP / 2, LANE_GAP / 2]) {
          this.slab(origin, marker-1.1, marker+1.1, near+4, near+22, nearY+.7, "#e1cfa58f", -20);
        }
      }
      for (let sample = 0; sample < 3; sample += 1) {
        const id = index * 3 + sample + segment.index * 81;
        const x = (this.noise(id, 72) - .5) * nearHalf * 1.55;
        const y = nearY + (farY - nearY) * .49 + .52;
        const z = near + (far - near) * (.4 + this.noise(id, 49)*.19);
        const size = 3 + this.noise(id, 7)*12;
        this.face(origin, [[x-size,y,z], [x-2,y,z-4], [x+size,y,z-2], [x+size*.4,y,z+3]],
          sample === 0 ? "#a4a08e5c" : "#444c466b", this.floor, -10);
      }
    }

    if (this.isNearby(segment, segment.length, progress)) {
      const corner = this.frameAt(segment, segment.length);
      this.face(corner, [[-ROAD_HALF,0,-ROAD_HALF,0,1], [ROAD_HALF,0,-ROAD_HALF,1,1],
        [ROAD_HALF,0,ROAD_HALF,1,0], [-ROAD_HALF,0,ROAD_HALF,0,0]], "#757365", this.floor, 0, "dirt");
      this.face(corner, [[-ROAD_HALF,0,ROAD_HALF], [ROAD_HALF,0,ROAD_HALF],
        [ROAD_HALF,-162,ROAD_HALF], [-ROAD_HALF,-162,ROAD_HALF]], "#50595d", this.floor, 14);
      const outerEdge = -segment.turn * ROAD_HALF;
      this.face(corner, [[outerEdge,0,-ROAD_HALF], [outerEdge,0,ROAD_HALF],
        [outerEdge,-162,ROAD_HALF], [outerEdge,-162,-ROAD_HALF]], "#454f56", this.floor, 13);
      this.slab(corner, -ROAD_HALF, ROAD_HALF, ROAD_HALF-9, ROAD_HALF, 1, "#929084", -2);
      const arrow = [[-40,-12], [1,-12], [1,-31], [55,0], [1,31], [1,12], [-40,12]];
      this.face(corner, arrow.map(([x,z]) => [x*segment.turn, 1.5, z]), "#f5be81", this.floor, -9);
      this.turnSign(this.frameAt(segment, segment.length+91, -segment.turn*47), segment.turn);
    }
    for (const offset of [300, 615]) {
      const approach = segment.length - offset;
      if (this.isNearby(segment, approach, progress)) {
        this.cornerMarker(this.frameAt(segment, approach, -segment.turn * (ROAD_HALF - 18)), segment.turn);
      }
    }
    for (const section of segment.sections) {
      if (section.kind !== "slope" || !this.isNearby(segment, section.start, progress)) continue;
      const marker = this.frameAt(segment, section.start - 65, trailHalf(segment, section.start - 65) - 10);
      this.box(marker, 0, 0, 0, 8, 59, 11, WOOD);
      this.box(marker, 0, 44, 0, 40, 31, 8, WOOD);
      this.face(marker, [[-13,62,-5], [-4,62,-5], [-4,68,-5], [4,68,-5], [4,62,-5], [13,62,-5],
        [0,50,-5]], "#fee0a5", this.models, -2);
    }
  }

  landmarks(segment, progress) {
    const end = segment.length - 223;
    for (let at = segment.index === 0 ? -288 : 219; at < end; at += 139) {
      if (!this.isNearby(segment, at, progress)) continue;
      if (this.compact && this.lowDetail && segment.start + at - progress > 1750) continue;
      const number = segment.index*31 + at;
      for (const side of [-1, 1]) {
        const half = trailHalf(segment, at);
        const marker = this.frameAt(segment, at, side*(half-6));
        const placement = this.noise(number, side+7);
        if (placement > .5) this.rock(marker, 7 + placement*6, -6);
        const drop = 58 + placement * 88;
        const offset = side < 0 ? half + 20 + (drop + 13) / 186 * 114
          : half + 48 + this.noise(number, side+9)*234;
        const tree = this.frameAt(segment, at+23, side*offset);
        const size = 57 + this.noise(number, side+13)*120;
        tree.y -= side < 0 ? drop : 19 + placement * 74;
        if (placement > .24) this.pine(tree, size * 1.29, number);
        if (side === 1 && placement < .72 && at < end - 325 && (segment.index === 0 || at > 325)) {
          const wall = this.frameAt(segment, at+12, half + 80 + placement*125);
          this.cliff(wall, Math.min(half + 1, 66 + placement*96), placement);
        }
      }
    }
  }

  cliff(frame, size, variation) {
    const bottom = -145;
    const q = size * 1.2;
    const peak = 98 + variation*235;
    const vertices = [[-q,bottom,-q], [q,bottom,-q*.68], [q*.72,peak,-q*.47], [-q*.45,peak*.73,-q*.7],
      [-q,bottom,q], [q,bottom,q], [q*.61,peak*1.04,q*.52], [-q*.52,peak*.53,q*.64]];
    this.prism(frame, vertices, ["#5e6263", "#4f595d", "#49525a", "#747775"], "rock");
    const [base, edge, ridge, top] = vertices;
    const crack = [.3*base[0]+.7*edge[0], bottom, .3*base[2]+.7*edge[2]-1];
    this.face(frame, [base, crack, [ridge[0]*.68, ridge[1]*.32, -q*.69], [top[0]+q*.2,top[1]*.79,-q*.73]],
      "#363c4160", this.models, -3);
  }

  pine(frame, height, seed) {
    if (imageReady(this.pineImage)) {
      const tile = this.compact && this.compactPine ? this.compactPine : null;
      this.billboard(frame, tile || this.pineImage, tile ? [0, 0, tile.width, tile.height] : SPRUCE_CROP, 0, height, {
        flip: this.noise(seed, 17) > .5, stretch: .78 + this.noise(seed, 42) * .58, tilt: (this.noise(seed, 94) - .5) * .10
      });
      return;
    }
    this.box(frame, 0, 0, 0, height*.042, height*.85, height*.044, WOOD);
    for (let i = 0; i < 4; i += 1) {
      const lowest = height*(.20 + i*.17);
      const top = height*(.61 + i*.15);
      const w = height*(.24-i*.044);
      const sway = (this.noise(i + seed, 32)-.5)*w*.44;
      this.face(frame, [[sway,top,0], [-w,lowest,-w*.31], [-w*.53,lowest+w*.19,-w*.58],
        [w*.82,lowest,-w*.31]], i % 2 === 0 ? "#314744" : "#3a514a", this.models, -.6);
      this.face(frame, [[sway,top,0], [-w*.64,lowest,w*.48], [w*.82,lowest,-w*.31]],
        "#466057", this.models, .4);
      this.face(frame, [[sway,top,0], [w*.82,lowest,-w*.31], [w*.44,lowest,w*.65]], "#283d3e");
    }
  }

  turnSign(frame, direction) {
    this.box(frame, -35, 0, 0, 14, 110, 21, STONE);
    this.box(frame, 35, 0, 0, 14, 110, 21, STONE);
    this.box(frame, 0, 65, 0, 110, 63, 18, DARK_STONE);
    this.box(frame, 0, 123, -1, 119, 8, 21, BRASS);
    const arrow = [[-35,-6], [7,-6], [7,-17], [36,0], [7,17], [7,6], [-35,6]];
    this.face(frame, arrow.map(([x,y]) => [direction*x, y+94, -10.1]), "#ffe6a5", this.models, -1);
  }

  cornerMarker(frame, direction) {
    this.box(frame, -direction * 23, 0, 0, 9, 82, 10, WOOD, "wood");
    this.box(frame, 0, 70, 0, 61, 31, 9, DARK_STONE);
    for (const offset of [-12, 9]) {
      const chevron = [[-7,-9], [0,-9], [10,0], [0,9], [-7,9], [3,0]];
      this.face(frame, chevron.map(([x,y]) => [direction*(x+offset), y+85, -5.1]), "#ffe6a5", this.models, -1);
    }
  }

  encounter(segment, event) {
    if (event.phase !== "done") {
      const marker = this.frameAt(segment, event.at - 310, -108);
      this.box(marker, 0, 0, 0, 7, 86, 11, WOOD, "wood");
      const sign = "#f6bd63";
      this.face(marker, [[0,112,-6], [31,64,-6], [-31,64,-6]], "#25282b", this.models, -1);
      this.face(marker, [[0,104,-7], [25,68,-7], [-25,68,-7]], sign, this.models, -2);
      const glyph = event.type === "climb"
        ? [[-4,74,-8], [4,74,-8], [4,86,-8], [10,86,-8], [0,97,-8], [-10,86,-8], [-4,86,-8]]
        : [[-3,80,-8], [3,80,-8], [4,94,-8], [-4,94,-8]];
      this.face(marker, glyph, "#25282b", this.models, -3);
      if (event.type !== "climb") this.face(marker, [[-3,73,-8], [3,73,-8], [3,77,-8], [-3,77,-8]], "#25282b", this.models, -3);
    }
    if (event.type === "rockfall") {
      const settled = event.phase === "resume" || event.phase === "done";
      if (!settled && !event.warned) return;
      for (let index = 0; index < 7; index += 1) {
        const phase = settled ? 1 : Math.max(0, Math.min(1, (event.age - index * .19) / 1.42));
        if (!settled && phase === 0) continue;
        const endX = (index % 2 ? -1 : 1) * (100 + index % 3 * 13);
        const frame = this.frameAt(segment, event.at + index * 22, blendValue(237, endX, phase));
        frame.y += (1 - phase * phase) * (158 + index * 13);
        this.rock(frame, (settled ? 9 : 20) + index % 3 * 4);
      }
    } else if (event.type === "goat" && event.phase !== "done" && event.phase !== "resume") {
      const crossing = event.phase === "crossing" ? Math.min(1, event.time / 1.65) : 0;
      const frame = this.frameAt(segment, event.at, crossing * 269);
      if (imageReady(this.goatImage)) {
        const sway = crossing > 0 ? Math.sin(crossing * 45) * .05 : Math.sin(event.age * 2.1) * .014;
        this.slab(frame, -28, 28, -9, 12, .9, "#1a212c48", -6);
        const rise = crossing > 0 ? Math.abs(Math.sin(crossing * 45)) * 2.1 : 0;
        this.billboard(frame, this.goatImage, MOUNTAIN_GOAT_CROP, rise, 70, { flip: crossing > 0, tilt: sway });
        return;
      }
      const fur = ["#d0c1a1", "#908479", "#6c655c", "#ddd4bd"];
      const horn = ["#5b534b", "#4b4742", "#302e2c", "#7e7263"];
      this.box(frame, -4, 21, 0, 51, 25, 20, fur);
      this.box(frame, 25, 36, -1, 17, 19, 15, fur);
      this.box(frame, 34, 36, -3, 11, 9, 13, fur);
      for (const side of [-1, 1]) {
        const stride = Math.sin(crossing * 48 + side * Math.PI / 2) * 5;
        this.box(frame, -19 + stride, 0, side * 7, 5, 25, 5, horn);
        this.box(frame, 13 - stride, 0, side * 7, 5, 25, 5, horn);
        this.box(frame, 22, 52, side * 5, 4, 10, 4, horn);
      }
    } else if (event.type === "climb") {
      for (let step = 0; step < CLIMB_STEPS; step += 1) {
        const grip = this.frameAt(segment, event.at + step * CLIMB_STRIDE + 29);
        this.box(grip, 0, -3, 0, 103 - step * 10, 13, 25, STONE, "rock");
      }
    }
  }

  drawCamp(frame, state) {
    const shell = "#5b654b";
    const shade = "#3a4136";
    this.face(frame, [[-35,0,-42], [36,0,-42], [0,47,-42]], shell);
    this.face(frame, [[-35,0,-42], [0,47,-42], [0,47,40], [-35,0,40]], "#72795a");
    this.face(frame, [[36,0,-42], [0,47,-42], [0,47,40], [36,0,40]], shade);
    this.face(frame, [[-17,0,-42.7], [17,0,-42.7], [0,32,-42.7]], "#242d2b", this.models, -2);
    for (let index = 0; index < 7; index += 1) {
      const angle = index * TAU / 7;
      this.box(frame, -29 + Math.cos(angle) * 14, 0, -71 + Math.sin(angle) * 14, 8, 5, 8, STONE, "rock");
    }
    this.box(frame, -29, 2, -71, 20, 4, 8, WOOD, "wood");
    if (state.mode === "camp") {
      const flicker = Math.sin(state.elapsed * 13) * 3;
      this.face(frame, [[-41,4,-73], [-18,4,-73], [-26,19+flicker,-73], [-32,11,-73], [-35,23-flicker,-73]], "#ff9f4f");
    }
  }

  rock(frame, size, bottom = 0) {
    this.prism(frame, [[-size*.94,bottom,-size*.56], [size*.76,bottom,-size*.64],
      [size*.57,bottom+size*1.87,-size*.26], [-size*.47,bottom+size*1.46,-size*.64],
      [-size,bottom,size*.58], [size,bottom,size*.77], [size*.39,bottom+size*1.61,size*.44],
      [-size*.63,bottom+size*1.25,size*.57]],
    ["#7b807c", "#545e60", "#4e585a", "#9b9e91"], "rock");
    this.face(frame, [[-size*.8,bottom+size*.13,-size*.57], [-size*.61,bottom+size*.79,-size*.61],
      [size*.08,bottom+size*.90,-size*.44], [-size*.05,bottom+size*.69,-size*.49]], "#a5a89a40", this.models, -4);
  }

  obstacle(frame, type) {
    if (type === "boulder") {
      this.rock(frame, 34);
      return;
    }
    if (type === "log") {
      this.box(frame, 0, 0, 0, 68, 18, 36, WOOD, "wood");
      this.box(frame, -4, 15, 3, 75, 20, 29, WOOD, "wood");
      this.box(frame, 1, 30, 2, 66, 6, 20, WOOD, "wood");
      this.face(frame, [[-32,20,-14], [21,25,-14], [27,27,-14], [-31,23,-14]], "#b2916a", this.models, -2);
      this.box(frame, 27, 5, 12, 15, 14, 34, WOOD);
      return;
    }
    this.box(frame, -36, -12, 11, 11, 128, 16, WOOD, "wood");
    this.box(frame, -4, 49, 0, 67, 22, 38, WOOD, "wood");
    this.box(frame, 15, 57, 8, 64, 13, 22, WOOD, "wood");
    this.face(frame, [[-7,63,-20], [6,63,-20], [6,59,-20], [14,59,-20],
      [0,51,-20], [-14,59,-20], [-7,59,-20]], "#f3cf95", this.models, -2);
  }

  coin(frame, height, angle) {
    const outer = [];
    const inner = [];
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const radius = 13;
    for (let index = 0; index < 12; index += 1) {
      const a = index * TAU / 12;
      const lateral = Math.cos(a) * radius;
      const vertical = Math.sin(a) * radius;
      outer.push([lateral*c, height+vertical, lateral*s]);
      inner.push([lateral*c*.69, height+vertical*.69, lateral*s*.69]);
    }
    const edge = outer.map(([x,y,z]) => [x+2*s, y, z-2*c]);
    this.face(frame, edge, "#ae692d", this.models, 1);
    this.face(frame, outer, "#ffdf87", this.models, 0);
    this.face(frame, inner, "#ec9b3e", this.models, -1);
    const mark = [[0,-6], [4,0], [0,6], [-4,0]];
    this.face(frame, mark.map(([x,y]) => [x*c, y+height, x*s]), "#fff0ab", this.models, -2);
  }

  limb(frame, x, a, b, width, depth, colors) {
    const dy = b[0]-a[0];
    const dz = b[1]-a[1];
    const scale = depth / (Math.hypot(dy, dz) * 2);
    const offsetY = -dz * scale;
    const offsetZ = dy * scale;
    const left = x - width/2;
    const right = x + width/2;
    this.prism(frame, [[left,a[0]-offsetY,a[1]-offsetZ], [right,a[0]-offsetY,a[1]-offsetZ],
      [right,b[0]-offsetY,b[1]-offsetZ], [left,b[0]-offsetY,b[1]-offsetZ],
      [left,a[0]+offsetY,a[1]+offsetZ], [right,a[0]+offsetY,a[1]+offsetZ],
      [right,b[0]+offsetY,b[1]+offsetZ], [left,b[0]+offsetY,b[1]+offsetZ]], colors);
  }

  runner(frame, state) {
    const boot = ["#352b42", "#281f34", "#211c30", "#795369"];
    const pants = ["#646358", "#474b48", "#3c4140", "#838276"];
    const coat = ["#797864", "#565d4e", "#515a4e", "#a8a28a"];
    const skin = ["#d59976", "#a8605d", "#a46562", "#edab88"];
    const pack = ["#8e6a4e", "#665543", "#5b4e40", "#bd9872"];
    const cloth = ["#a4b2a2", "#71877d", "#5b786e", "#c5d1b1"];
    const hair = ["#413732", "#252829", "#292b2a", "#655645"];
    const air = state.height > 0;
    const sliding = state.sliding;
    const staged = state.mode === "ready";
    const pose = staged ? 1.08 : state.gait * TAU;
    const bob = air ? 0 : Math.sin(pose * 2) * 1.7 * easeBetween(24, 160, state.speed) * (1 - state.crouch);
    const rise = state.height + bob;
    const shadowFade = 1 - easeBetween(0, 79, state.height) * .78;
    for (let ring = 0; ring < 5; ring += 1) {
      const shadow = [];
      const spread = (1.12 - ring * .13) * (1 + state.height * .002);
      for (let step = 0; step < 20; step += 1) {
        const t = step * TAU / 20;
        shadow.push([Math.cos(t)*24*spread, 1.4+ring*.16, Math.sin(t)*29*spread]);
      }
      this.face(frame, shadow, `rgba(18, 22, 30, ${shadowFade * (.054 + ring * .014)})`, this.floor, -4 - ring);
    }
    if (state.mode === "running" && !air) {
      for (let index = 0; index < 6; index += 1) {
        const phase = (state.elapsed * (sliding ? 4.8 : 3.4) + index / 6) % 1;
        const x = (index % 2 === 0 ? -1 : 1) * (6 + phase*24);
        this.slab(frame, x-3-phase*3, x+3+phase*3, -17-phase*69, -10-phase*69, 3, "#eec19a7d", -6);
      }
    }
    const opacity = 1 - easeBetween(.52, .87, this.eye);
    if (opacity < .005) return;
    if (imageReady(this.hikerSheet)) {
      const image = this.hikerMotion.draw(state, this.hikerSheet, this.hikerActions);
      const balance = Math.max(-.11, Math.min(.11, state.lateralVelocity * .00014));
      const rock = Math.sin(pose) * .027 * (1 - state.crouch) * easeBetween(24, 160, state.speed);
      const actorHeight = 96 - state.impact * 7;
      this.billboard(frame, image, [0, 0, image.width, image.height], state.height + Math.max(0, bob), actorHeight, {
        tilt: balance + rock - this.camera.roll * .63, opacity
      });
      return;
    }
    for (const side of [-1, 1]) {
      const stride = Math.sin(pose + (side === -1 ? Math.PI : 0));
      const hip = sliding ? [12,-14] : [39+rise,-2];
      const knee = sliding ? [13,4] : air ? [28+rise, side*15+10] : [21+bob, stride*19+4];
      const foot = sliding ? [5,29-side*8] : air ? [8+rise, side*12-5] : [4+Math.max(0, -stride)*10, stride*25-5];
      this.limb(frame, side*7, knee, hip, 11, 10, pants);
      this.limb(frame, side*7, foot, knee, 9, 9, pants);
      this.box(frame, side*7, foot[0]-3, foot[1]+3, 11, 7, 17, boot);
      const shoulder = sliding ? [27,2] : [63+rise,5];
      const elbow = sliding ? [12,12] : [48+rise, -stride*11-6];
      const hand = sliding ? [11,22] : [51+rise, -stride*18+6];
      this.limb(frame, side*17, elbow, shoulder, 8, 9, coat);
      this.limb(frame, side*17, elbow, hand, 7, 7, skin);
      this.box(frame, side*17, hand[0]-3, hand[1], 7, 7, 8, skin);
    }
    const low = sliding ? [11,-16] : [36+rise,0];
    const high = sliding ? [25,4] : [65+rise,6];
    this.limb(frame, 0, low, high, 29, 16, coat);
    const packLow = sliding ? [19,-18] : [43+rise,-11];
    const packHigh = sliding ? [31,-2] : [63+rise,-6];
    this.limb(frame, 0, packLow, packHigh, 22, 10, pack);
    const stripeLow = [packLow[0]+3, packLow[1]-5];
    const stripeHigh = [packHigh[0]-4, packHigh[1]-5];
    for (const side of [-1, 1]) this.limb(frame, side*7, stripeLow, stripeHigh, 3, 2, BRASS);
    const headY = sliding ? 23 : 65 + rise;
    const headZ = sliding ? 16 : 7;
    this.box(frame, 0, headY, headZ, 17, 16, 17, skin);
    this.box(frame, 0, headY+9, headZ-1, 18, 11, 18, hair);
    this.box(frame, 0, headY+8, headZ-1, 19, 4, 19, cloth);
    this.limb(frame, -6, [headY+6 + Math.sin(pose)*2,-24], [headY+10,headZ-9], 5, 2, cloth);
  }
}
