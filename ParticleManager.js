import * as THREE from './libs/three.module.js';

// Pre-allocate temporary objects to avoid garbage collection during the render loop
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _color = new THREE.Color();

// Note: This manager handles 3D debris shards (Tetrahedrons) for physical realism,
// rather than 2D billboards.
export class ParticleManager {
    constructor(scene, maxCount = 2000) {
        this.scene = scene;
        this.maxCount = maxCount;
        this.particles = [];
        
        // Using low-poly tetrahedrons for debris. 
        // They look sharp and jagged from all angles, perfect for concrete/glass shards.
        const geometry = new THREE.TetrahedronGeometry(0.08, 0);
        
        // Standard material allows the particles to catch light and cast shadows,
        // making them feel like physical objects rather than just VFX.
        const material = new THREE.MeshStandardMaterial({
            color: 0xffffff, // White base allows for dynamic tinting via instanceColor
            roughness: 0.9,
            metalness: 0.1,
            flatShading: true
        });

        this.mesh = new THREE.InstancedMesh(geometry, material, maxCount);
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.castShadow = true; 
        this.mesh.receiveShadow = true;
        
        this.scene.add(this.mesh);
        
        // Initialize particle pool
        for (let i = 0; i < maxCount; i++) {
            this.particles.push({
                active: false,
                position: new THREE.Vector3(),
                velocity: new THREE.Vector3(),
                rotationAxis: new THREE.Vector3(),
                rotationSpeed: 0,
                life: 0,
                maxLife: 0,
                scale: 1.0,
                quaternion: new THREE.Quaternion()
            });
            
            // Move inactive particles to infinite void
            _matrix.setPosition(0, -999, 0);
            this.mesh.setMatrixAt(i, _matrix);
            this.mesh.setColorAt(i, _color.setHex(0xffffff));
        }
    }

    spawn(position, count = 10, scaleMultiplier = 1.0, color = 0x888888) {
        let spawned = 0;
        _color.set(color); 

        for (let i = 0; i < this.maxCount; i++) {
            if (spawned >= count) break;
            const p = this.particles[i];
            
            if (!p.active) {
                p.active = true;
                
                // Randomize start position slightly to avoid z-fighting at origin
                const spread = 0.5 * scaleMultiplier;
                p.position.set(
                    position.x + (Math.random() - 0.5) * spread,
                    position.y + (Math.random() - 0.5) * spread,
                    position.z + (Math.random() - 0.5) * spread
                );
                
                // Explosion velocity logic with upward bias
                const speed = 5.0 + Math.random() * 8.0; 
                p.velocity.set(
                    (Math.random() - 0.5),
                    (Math.random() * 0.5 + 0.2), 
                    (Math.random() - 0.5)
                ).normalize().multiplyScalar(speed);
                
                // Random tumble parameters
                p.rotationAxis.set(Math.random(), Math.random(), Math.random()).normalize();
                p.rotationSpeed = (Math.random() + 1.0) * 10.0;
                p.quaternion.set(0, 0, 0, 1);
                
                p.life = 1.0;
                p.maxLife = 1.0 + Math.random(); 
                
                p.scale = 0.3 + Math.random() * 0.5; 
                
                this.mesh.setColorAt(i, _color);
                
                spawned++;
            }
        }
        
        if (spawned > 0 && this.mesh.instanceColor) {
            this.mesh.instanceColor.needsUpdate = true;
        }
    }

    update(dt) {
        let activeCount = 0;
        
        for (let i = 0; i < this.maxCount; i++) {
            const p = this.particles[i];
            
            if (p.active) {
                // Simple Physics: Gravity
                p.velocity.y -= 15.0 * dt; 
                p.position.addScaledVector(p.velocity, dt);
                
                // Floor Collision
                if (p.position.y < 0) {
                    p.position.y = 0;
                    p.velocity.y *= -0.4; // Dampen bounce
                    p.velocity.x *= 0.8;  // Ground friction
                    p.velocity.z *= 0.8;
                }
                
                // Rotation
                const rotStep = p.rotationSpeed * dt;
                const deltaRot = new THREE.Quaternion();
                deltaRot.setFromAxisAngle(p.rotationAxis, rotStep);
                p.quaternion.multiplyQuaternions(deltaRot, p.quaternion);
                
                // Life decay
                p.life -= dt / p.maxLife;
                
                // Scale animation: Shrink when dying
                let currentScale = p.scale;
                if (p.life < 0.2) {
                    currentScale = p.scale * (p.life / 0.2);
                }

                if (p.life <= 0) {
                    p.active = false;
                    currentScale = 0;
                } else {
                    activeCount++;
                }
                
                // Update Matrix
                _position.copy(p.position);
                _quaternion.copy(p.quaternion);
                _scale.setScalar(currentScale);
                
                _matrix.compose(_position, _quaternion, _scale);
                this.mesh.setMatrixAt(i, _matrix);
            }
        }
        
        if (activeCount > 0) {
            this.mesh.instanceMatrix.needsUpdate = true;
        }
    }
    
    reset() {
        for (let i = 0; i < this.maxCount; i++) {
            const p = this.particles[i];
            
            // Hard reset: kill everything
            p.active = false;
            p.life = 0;
            p.scale = 0;

            // Move to deep underground storage
            _matrix.setPosition(0, -999, 0);
            this.mesh.setMatrixAt(i, _matrix);
        }
        
        this.mesh.instanceMatrix.needsUpdate = true;
    }
}