import * as THREE from './libs/three.module.js';

export const StressShaderMixin = {
    uniforms: {
        uStress: { value: 0.0 },
        uBaseColor: { value: new THREE.Color(0xffffff) } 
    },

    onBeforeCompile: function (shader) {
        shader.uniforms.uStress = this.userData.uStress;

        shader.vertexShader = `
            varying vec2 vStressUv; 
        ` + shader.vertexShader;

        shader.vertexShader = shader.vertexShader.replace(
            '#include <uv_vertex>',
            `
            #include <uv_vertex>
            vStressUv = uv; 
            `
        );
        
        shader.vertexShader = shader.vertexShader.replace(
            '#include <worldpos_vertex>',
            `
            #include <worldpos_vertex>
            vStressUv = uv;
            `
        );

        shader.fragmentShader = `
            uniform float uStress;
            varying vec2 vStressUv; 
            
            // Standard pseudo-random generator
            float random(vec2 st) {
                return fract(sin(dot(st.xy, vec2(12.9898,78.233))) * 43758.5453123);
            }

            // Simple Value Noise
            float valueNoise(vec2 st) {
                vec2 i = floor(st);
                vec2 f = fract(st);
                float a = random(i);
                float b = random(i + vec2(1.0, 0.0));
                float c = random(i + vec2(0.0, 1.0));
                float d = random(i + vec2(1.0, 1.0));
                vec2 u = f * f * (3.0 - 2.0 * f);
                return mix(a, b, u.x) + (c - a)* u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
            }

            // Ridged FBM - Creates lightning-like or vein-like patterns
            // Perfect for cracks because it creates sharp peaks
            float ridgedFBM(vec2 p) {
                float total = 0.0;
                float amplitude = 0.5;
                float frequency = 1.0;
                float maxValue = 0.0;

                for(int i = 0; i < 3; i++) {
                    float n = valueNoise(p * frequency);
                    // Invert and sharpen noise
                    n = 1.0 - abs(n * 2.0 - 1.0);
                    n = pow(n, 2.0); 
                    total += n * amplitude;
                    maxValue += amplitude;
                    amplitude *= 0.5;
                    frequency *= 2.0;
                    p = p * 1.5 + vec2(0.3, 0.7); 
                }
                return total / maxValue;
            }
        ` + shader.fragmentShader;

        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <dithering_fragment>',
            `
            #include <dithering_fragment>

            // Optimization: Skip expensive noise calc if stress is negligible
            if (uStress > 0.05) {
                vec2 uv = vStressUv * 4.0; 
                
                // Domain warping: distorts the UVs before sampling noise
                // makes cracks look jagged and organic rather than straight lines
                vec2 warp = vec2(
                    valueNoise(uv + vec2(0.0, 0.0)),
                    valueNoise(uv + vec2(5.2, 1.3))
                );
                uv += warp * 0.5; 

                float crackSignal = ridgedFBM(uv);
                
                // Tuned thresholds for visual clarity
                float crackThreshold = 0.85; 
                float thickness = 0.05 * uStress; 
                
                // Calculate the dark inner line of the crack
                float crackMask = smoothstep(crackThreshold - thickness, crackThreshold, crackSignal);
                
                // Calculate a faint white highlight around the edges (stress whitening)
                float highlightMask = smoothstep(crackThreshold - thickness - 0.05, crackThreshold - 0.02, crackSignal);
                highlightMask -= crackMask; 

                vec3 black = vec3(0.02, 0.02, 0.02);
                vec3 white = gl_FragColor.rgb * 2.0; 

                // Apply highlight
                gl_FragColor.rgb = mix(gl_FragColor.rgb, white, highlightMask * uStress * 0.8);
                
                // Apply dark crack
                float visibility = smoothstep(0.1, 0.8, uStress);
                gl_FragColor.rgb = mix(gl_FragColor.rgb, black, crackMask * visibility);
            }
            `
        );
    }
};