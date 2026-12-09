import * as THREE from 'three';

/**
 * Custom GLSL River Water-to-Ice ShaderMaterial.
 * Smoothly transforms animated flowing alpine water (Voronoi caustics, sun glints,
 * shoreline foam) into solid crystalline glacier ice with subsurface cracks wherever
 * the live uFreezeMap DataTexture approaches 1.0!
 */
export function createRiverMaterial(freezeTexture: THREE.DataTexture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uFreezeMap: { value: freezeTexture },
      uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
      uDeepWater: { value: new THREE.Color(0x0d4f73) },
      uShallowWater: { value: new THREE.Color(0x2890b5) },
      uIceDeep: { value: new THREE.Color(0x8fd6f2) },
      uIceSurface: { value: new THREE.Color(0xe5f6ff) },
      uFogColor: { value: new THREE.Color(0xc7d7e4) },
      uFogDensity: { value: 0.0085 },
    },
    vertexShader: `
      uniform float uTime;
      uniform sampler2D uFreezeMap;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vFreeze;

      void main() {
        vUv = uv;
        float freeze = texture2D(uFreezeMap, uv).r;
        vFreeze = freeze;

        vec3 pos = position;
        // Flowing river ripple that halts and slightly thickens upward when frozen solid
        float liquidWave = (
          sin(pos.z * 0.85 - uTime * 2.6 + pos.x * 0.6) * 0.045 +
          cos(pos.x * 1.4 + pos.z * 0.5 - uTime * 1.9) * 0.025
        ) * (1.0 - smoothstep(0.15, 0.85, freeze));

        float iceThickness = smoothstep(0.15, 0.9, freeze) * 0.09;
        pos.y += liquidWave + iceThickness;

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform sampler2D uFreezeMap;
      uniform vec3 uSunDir;
      uniform vec3 uDeepWater;
      uniform vec3 uShallowWater;
      uniform vec3 uIceDeep;
      uniform vec3 uIceSurface;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vFreeze;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      // Cellular Voronoi distance for both water caustics and glacier ice fracture lines
      float voronoiEdge(vec2 p) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float md = 8.0;
        float md2 = 8.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = vec2(hash21(n + g), hash21(n + g + 17.3));
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < md) {
              md2 = md;
              md = d;
            } else if (d < md2) {
              md2 = d;
            }
          }
        }
        return sqrt(md2) - sqrt(md);
      }

      void main() {
        float freeze = clamp(texture2D(uFreezeMap, vUv).r, 0.0, 1.0);
        float iceMask = smoothstep(0.18, 0.72, freeze);

        // Edge factor (0 at banks, 1 at center)
        float bankFactor = sin(vUv.x * 3.14159265);
        vec3 viewDir = normalize(cameraPosition - vWorldPos);

        // --- Flowing Water shading ---
        vec2 flowUv = vec2(vWorldPos.x * 0.24, vWorldPos.z * 0.24 - uTime * 0.55);
        float n1 = noise(flowUv * 2.6);
        float n2 = noise(flowUv * 5.2 + vec2(1.7, -uTime * 0.35));
        float caustic = pow(clamp(1.0 - voronoiEdge(flowUv * 2.2), 0.0, 1.0), 3.0);

        vec3 waterNormal = normalize(vec3(
          (n1 - 0.5) * 0.24 + (n2 - 0.5) * 0.12,
          1.0,
          (n2 - 0.5) * 0.24
        ));

        vec3 waterCol = mix(uShallowWater, uDeepWater, smoothstep(0.05, 0.65, bankFactor));
        waterCol += vec3(0.32, 0.58, 0.70) * caustic * 0.42;

        // Shoreline white foam
        float foamEdge = (1.0 - smoothstep(0.0, 0.22, bankFactor));
        float foamNoise = smoothstep(0.42, 0.76, n1 * 0.6 + n2 * 0.4 + foamEdge * 0.55);
        waterCol = mix(waterCol, vec3(0.88, 0.94, 0.98), foamEdge * foamNoise * 0.85);

        // Fresnel sky reflection + Sun specular
        float fresnel = pow(1.0 - max(dot(viewDir, waterNormal), 0.0), 3.2);
        waterCol = mix(waterCol, vec3(0.75, 0.86, 0.95), fresnel * 0.48);

        vec3 halfVec = normalize(uSunDir + viewDir);
        float waterSpec = pow(max(dot(waterNormal, halfVec), 0.0), 96.0);
        waterCol += vec3(1.0, 0.95, 0.86) * waterSpec * 0.75;

        // --- Solid Frozen Glacier Ice shading ---
        vec2 iceCoord = vWorldPos.xz * 0.48;
        float cracks = 1.0 - smoothstep(0.0, 0.085, voronoiEdge(iceCoord));
        float frostNoise = noise(iceCoord * 3.1);
        vec3 iceNormal = normalize(vec3(
          (frostNoise - 0.5) * 0.35,
          1.0,
          (cracks - 0.3) * 0.28
        ));
        vec3 iceCol = mix(uIceDeep, uIceSurface, 0.48 + frostNoise * 0.35);
        // Bright white crystalline fracture seams & frost rim
        iceCol = mix(iceCol, vec3(0.98, 0.995, 1.0), cracks * 0.75);
        float iceSpec = pow(max(dot(iceNormal, halfVec), 0.0), 42.0);
        float iceFresnel = pow(1.0 - max(dot(viewDir, iceNormal), 0.0), 2.5);
        iceCol += vec3(0.85, 0.96, 1.0) * (iceSpec * 0.65 + iceFresnel * 0.28);

        // Frosty crystallizing transition rim right at freeze ~0.2..0.45
        float slushRim = smoothstep(0.08, 0.28, freeze) * (1.0 - smoothstep(0.35, 0.68, freeze));

        vec3 finalCol = mix(waterCol, iceCol, iceMask);
        finalCol = mix(finalCol, vec3(0.88, 0.97, 1.0), slushRim * 0.55);

        // Exponential distance fog matching scene.fog
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        finalCol = mix(finalCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        float alpha = mix(0.86, 0.98, iceMask);
        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
  });
}

/**
 * Custom GLSL Relativistic Accretion Disk Shader for the Black Hole Singularity.
 */
export function createAccretionDiskMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      varying vec2 vUv;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 centered = (vUv - 0.5) * 2.0;
        float r = length(centered);
        if (r > 1.0 || r < 0.25) discard;

        float angle = atan(centered.y, centered.x);
        float spiral = angle + 5.6 / (r + 0.16) - uTime * 4.4;

        float swirl1 = noise(vec2(spiral * 2.6, r * 12.0 - uTime * 1.8));
        float swirl2 = noise(vec2(spiral * 5.2 + 2.1, r * 22.0 - uTime * 3.1));
        float streaks = swirl1 * 0.58 + swirl2 * 0.42;

        float innerPhoton = smoothstep(0.44, 0.27, r);
        float outerFade = smoothstep(1.0, 0.44, r) * smoothstep(0.25, 0.30, r);

        // High-contrast relativistic disk: dark cosmic violet outer, blazing orange mid, incandescent gold-white photon ring
        vec3 outerCol = vec3(0.22, 0.05, 0.48);
        vec3 midViolet = vec3(0.58, 0.18, 0.92);
        vec3 fireCol = vec3(1.0, 0.44, 0.10);
        vec3 coreCol = vec3(1.0, 0.94, 0.78);

        vec3 col = mix(outerCol, midViolet, smoothstep(0.95, 0.58, r));
        col = mix(col, fireCol, smoothstep(0.66, 0.36, r) * (0.55 + streaks * 0.65));
        col = mix(col, coreCol, innerPhoton * 0.92);
        col *= (0.72 + streaks * 0.55);

        float alpha = outerFade * (0.68 + streaks * 0.32) * uIntensity;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
      }
    `,
  });
}

/**
 * Custom GLSL Event Horizon & Gravitational Lensing Rim Shader.
 */
export function createEventHorizonMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vec3 viewDir = normalize(vViewPos);
        float fresnel = pow(1.0 - max(dot(viewDir, vNormal), 0.0), 3.6);
        float shimmer = 0.85 + 0.15 * sin(uTime * 7.0 + vNormal.y * 8.0);
        vec3 rim = mix(vec3(0.55, 0.20, 0.98), vec3(1.0, 0.68, 0.25), fresnel) * fresnel * 2.1 * shimmer;
        gl_FragColor = vec4(rim, 1.0);
      }
    `,
  });
}

/**
 * Diegetic ground-projected targeting rune ring shader.
 */
export function createTargetingReticleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0xff6b24) },
      uIsCleave: { value: 0.0 },
      uCleaveAngle: { value: 0.45 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uIsCleave;
      uniform float uCleaveAngle;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float angle = atan(p.y, p.x);
        float outerRing = smoothstep(0.95, 0.90, r) * smoothstep(0.82, 0.87, r);
        float innerRing = smoothstep(0.42, 0.39, r) * smoothstep(0.33, 0.36, r);
        float ticks = step(0.55, sin(angle * 12.0 + uTime * 2.0)) *
                      smoothstep(0.82, 0.78, r) * smoothstep(0.66, 0.70, r);
        float centerDot = smoothstep(0.10, 0.04, r);

        // Directional slash line when Rift Cleave is selected
        float c = cos(uCleaveAngle);
        float s = sin(uCleaveAngle);
        vec2 rp = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
        float slashLine = smoothstep(0.055, 0.012, abs(rp.y)) * smoothstep(0.96, 0.85, abs(rp.x));

        float ringMask = outerRing * 0.95 + innerRing * 0.65 + ticks * 0.5 + centerDot * 0.85;
        float mask = mix(ringMask, outerRing * 0.55 + slashLine * 1.15 + centerDot * 0.6, uIsCleave);

        float alpha = clamp(mask * 0.82, 0.0, 0.92);
        if (alpha < 0.02) discard;

        gl_FragColor = vec4(uColor * (1.0 + slashLine * uIsCleave * 0.5), alpha);
      }
    `,
  });
}

/**
 * Glowing crescent blade shader for the Rift Cleave spell.
 */
export function createCleaveBladeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uOpacity: { value: 1.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        // Tapered crescent glow along arc
        float edge = sin(vUv.x * 3.14159265);
        float core = pow(sin(vUv.y * 3.14159265), 1.6);
        vec3 col = mix(vec3(0.95, 0.62, 0.16), vec3(1.0, 0.98, 0.86), core);
        float alpha = edge * core * uOpacity;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col * 1.4, alpha);
      }
    `,
  });
}

/**
 * Enhances a Three.js MeshStandardMaterial with world-space procedural micro-detail
 * via onBeforeCompile: tactile meadow grain, triplanar alpine granite rock strata on
 * steep cliffs & crater walls, cracked volcanic obsidian with glowing pulsing magma
 * fissures (driven by aTerrainState.y), and sparkling glacier frost facets (aTerrainState.z).
 */
export function enhanceTerrainMaterial(
  material: THREE.MeshStandardMaterial
): { uTime: { value: number } } {
  const uniforms = {
    uTime: { value: 0 },
  };

  material.customProgramCacheKey = () => 'aetherforge-terrain-triplanar-v1';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aTerrainState;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        varying vec3 vTerrainState;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTerrainState = aTerrainState;
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        varying vec3 vTerrainState;

        float tHash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.53);
          return fract(p.x * p.y);
        }

        float tNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(tHash21(i), tHash21(i + vec2(1.0, 0.0)), u.x),
            mix(tHash21(i + vec2(0.0, 1.0)), tHash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float tVoronoiCrack(vec2 p) {
          vec2 n = floor(p);
          vec2 f = fract(p);
          float md = 8.0;
          float md2 = 8.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = vec2(tHash21(n + g), tHash21(n + g + 19.7));
              vec2 r = g + o - f;
              float d = dot(r, r);
              if (d < md) {
                md2 = md;
                md = d;
              } else if (d < md2) {
                md2 = d;
              }
            }
          }
          return sqrt(md2) - sqrt(md);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 wPos = vTerrainWorldPos;
          vec3 wNorm = normalize(vTerrainWorldNormal);
          float scorch = clamp(vTerrainState.x, 0.0, 1.0);
          float heat = clamp(vTerrainState.y, 0.0, 1.0);
          float frost = clamp(vTerrainState.z, 0.0, 1.0);

          // Triplanar blend weights for crisp rock strata on vertical crater walls & cliffs
          vec3 triW = pow(abs(wNorm), vec3(4.0));
          triW /= max(triW.x + triW.y + triW.z, 0.0001);

          float slopeAmt = smoothstep(0.14, 0.52, 1.0 - abs(wNorm.y));

          // 1. Flat alpine meadow & soil grain (crisp up-close in First-Person Mode)
          float grassFine = tNoise(wPos.xz * 2.6) * 0.65 + tNoise(wPos.xz * 7.8) * 0.35;
          float meadowMask = (1.0 - slopeAmt) * (1.0 - scorch * 0.85) * (1.0 - frost * 0.85);
          diffuseColor.rgb *= mix(1.0, 0.82 + grassFine * 0.36, meadowMask);

          // 2. Triplanar granite strata & rock fracture bands on steep slopes & crater bowls
          float strataX = tNoise(vec2(wPos.z * 0.55, wPos.y * 2.4)) * 0.65 +
                          tNoise(vec2(wPos.z * 1.9, wPos.y * 5.6)) * 0.35;
          float strataZ = tNoise(vec2(wPos.x * 0.55, wPos.y * 2.4)) * 0.65 +
                          tNoise(vec2(wPos.x * 1.9, wPos.y * 5.6)) * 0.35;
          float strataY = tNoise(wPos.xz * 1.35) * 0.65 + tNoise(wPos.xz * 3.8) * 0.35;
          float strata = strataX * triW.x + strataY * triW.y + strataZ * triW.z;
          float rockBand = sin(wPos.y * 3.4 + strata * 2.8) * 0.5 + 0.5;
          vec3 rockTint = mix(vec3(0.70, 0.72, 0.76), vec3(1.18, 1.15, 1.10), strata * 0.72 + rockBand * 0.28);
          diffuseColor.rgb *= mix(vec3(1.0), rockTint, slopeAmt * (1.0 - frost * 0.65));

          // 3. Scorched volcanic basalt fracture plates
          if (scorch > 0.04) {
            float crackDist = tVoronoiCrack(wPos.xz * 0.68 + vec2(wPos.y * 0.35));
            float plateShade = smoothstep(0.02, 0.22, crackDist);
            diffuseColor.rgb *= mix(1.0, 0.45 + plateShade * 0.65, scorch * 0.85);
          }

          // 4. Sparkling crystalline glacier frost facets
          if (frost > 0.04) {
            float crystal = tNoise(wPos.xz * 4.4) * 0.6 + tNoise(wPos.xz * 11.5) * 0.4;
            float sparkle = pow(crystal, 3.0) * 0.45;
            diffuseColor.rgb += vec3(0.24, 0.38, 0.48) * sparkle * frost;
          }
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float heat = clamp(vTerrainState.y, 0.0, 1.0);
          if (heat > 0.03) {
            vec2 mCoord = vTerrainWorldPos.xz * 0.62 + vec2(vTerrainWorldPos.y * 0.3);
            float crackEdge = 1.0 - smoothstep(0.0, 0.145, tVoronoiCrack(mCoord));
            float pulse = 0.82 + 0.18 * sin(uTime * 3.4 + vTerrainWorldPos.x * 0.9 - vTerrainWorldPos.z * 0.7);
            float magmaMask = clamp(crackEdge * (0.65 + heat * 0.65) + pow(heat, 2.2) * 0.42, 0.0, 1.0);
            vec3 magmaCol = mix(vec3(0.95, 0.20, 0.02), vec3(1.0, 0.78, 0.24), clamp(crackEdge * heat * 1.4, 0.0, 1.0));
            totalEmissiveRadiance += magmaCol * magmaMask * heat * 1.75 * pulse;
          }
        }`
      );
  };

  material.needsUpdate = true;
  return uniforms;
}

/**
 * Custom GLSL Flooded-Crater Water-to-Ice ShaderMaterial.
 * Spans the valley at waterLevel and renders animated caustic water with shoreline foam
 * inside any crater connected to the river (uFloodMap.r), seamlessly freezing into solid
 * fractured glacier ice wherever Glacier frost coats the crater (uFloodMap.g).
 */
export function createFloodWaterMaterial(
  floodDataTex: THREE.DataTexture
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uFloodMap: { value: floodDataTex },
      uSunDir: { value: new THREE.Vector3(0.55, 0.72, 0.42).normalize() },
      uDeepWater: { value: new THREE.Color(0x0d4f73) },
      uShallowWater: { value: new THREE.Color(0x2890b5) },
      uIceDeep: { value: new THREE.Color(0x8fd6f2) },
      uIceSurface: { value: new THREE.Color(0xe5f6ff) },
      uFogColor: { value: new THREE.Color(0xc7d7e4) },
      uFogDensity: { value: 0.0085 },
    },
    vertexShader: `
      uniform float uTime;
      uniform sampler2D uFloodMap;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 floodSample = texture2D(uFloodMap, uv);
        float freeze = floodSample.g;
        vec3 pos = position;

        float wave = (
          sin(pos.z * 0.9 - uTime * 2.2 + pos.x * 0.7) * 0.032 +
          cos(pos.x * 1.3 + pos.z * 0.6 - uTime * 1.7) * 0.02
        ) * (1.0 - smoothstep(0.18, 0.82, freeze));

        pos.y += wave + smoothstep(0.18, 0.85, freeze) * 0.07;

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform sampler2D uFloodMap;
      uniform vec3 uSunDir;
      uniform vec3 uDeepWater;
      uniform vec3 uShallowWater;
      uniform vec3 uIceDeep;
      uniform vec3 uIceSurface;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float voronoiEdge(vec2 p) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float md = 8.0;
        float md2 = 8.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = vec2(hash21(n + g), hash21(n + g + 17.3));
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < md) {
              md2 = md;
              md = d;
            } else if (d < md2) {
              md2 = d;
            }
          }
        }
        return sqrt(md2) - sqrt(md);
      }

      void main() {
        vec4 floodData = texture2D(uFloodMap, vUv);
        float mask = smoothstep(0.14, 0.56, floodData.r);
        if (mask < 0.02) discard;

        float freeze = clamp(floodData.g, 0.0, 1.0);
        float depth = clamp(floodData.b, 0.0, 1.0);
        float iceMask = smoothstep(0.22, 0.72, freeze);

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec2 flowUv = vec2(vWorldPos.x * 0.25 + sin(uTime * 0.35) * 0.08, vWorldPos.z * 0.25 - uTime * 0.32);
        float n1 = noise(flowUv * 2.7);
        float n2 = noise(flowUv * 5.1 + vec2(1.4, -uTime * 0.28));
        float caustic = pow(clamp(1.0 - voronoiEdge(flowUv * 2.2), 0.0, 1.0), 3.0);

        vec3 waterNormal = normalize(vec3(
          (n1 - 0.5) * 0.22 + (n2 - 0.5) * 0.12,
          1.0,
          (n2 - 0.5) * 0.22
        ));

        vec3 waterCol = mix(uShallowWater, uDeepWater, smoothstep(0.05, 0.65, depth));
        waterCol += vec3(0.32, 0.58, 0.70) * caustic * 0.42;

        // Shoreline crater-rim foam where water shallows out
        float shoreEdge = 1.0 - smoothstep(0.0, 0.26, depth);
        float foamNoise = smoothstep(0.38, 0.75, n1 * 0.6 + n2 * 0.4 + shoreEdge * 0.55);
        waterCol = mix(waterCol, vec3(0.88, 0.94, 0.98), shoreEdge * foamNoise * 0.85);

        float fresnel = pow(1.0 - max(dot(viewDir, waterNormal), 0.0), 3.2);
        waterCol = mix(waterCol, vec3(0.75, 0.86, 0.95), fresnel * 0.45);
        vec3 halfVec = normalize(uSunDir + viewDir);
        float waterSpec = pow(max(dot(waterNormal, halfVec), 0.0), 92.0);
        waterCol += vec3(1.0, 0.95, 0.86) * waterSpec * 0.72;

        // Frozen crater ice
        vec2 iceCoord = vWorldPos.xz * 0.48;
        float cracks = 1.0 - smoothstep(0.0, 0.085, voronoiEdge(iceCoord));
        float frostNoise = noise(iceCoord * 3.1);
        vec3 iceNormal = normalize(vec3((frostNoise - 0.5) * 0.35, 1.0, (cracks - 0.3) * 0.28));
        vec3 iceCol = mix(uIceDeep, uIceSurface, 0.48 + frostNoise * 0.35);
        iceCol = mix(iceCol, vec3(0.98, 0.995, 1.0), cracks * 0.75);
        float iceSpec = pow(max(dot(iceNormal, halfVec), 0.0), 42.0);
        iceCol += vec3(0.85, 0.96, 1.0) * iceSpec * 0.62;

        vec3 finalCol = mix(waterCol, iceCol, iceMask);
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        finalCol = mix(finalCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        float alpha = mix(0.86, 0.98, iceMask) * mask;
        gl_FragColor = vec4(finalCol, alpha);
      }
    `,
  });
}
