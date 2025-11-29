import * as THREE from './libs/three.module.js';
import * as CANNON from './libs/cannon-es.js';
import { getMaterialConfig, TextureCache } from './Material.js';
import { StressShaderMixin } from './StressShader.js';

const textureLoader = new THREE.TextureLoader();

class FractureObject {
    constructor(scene, world, config = {}) {
        this.scene = scene;
        this.world = world;
        this.CANNON = CANNON;
        this.particleManager = config.particleManager || null;
        
        this.usePBR = true; 
        
        // Some objects like foundations should receive stress but never actually shatter.
        // Defaulting to true unless explicitly disabled.
        this.isBreakable = (config.breakable !== undefined) ? config.breakable : true;

        this.materialConfig = typeof config.material === 'string' 
            ? getMaterialConfig(config.material) 
            : (config.material || getMaterialConfig('DEFAULT'));

        // Determine bounding box and fracture strategy
        const size = typeof config.size === 'number' 
            ? new THREE.Vector3(config.size, config.size, config.size) 
            : (config.size || new THREE.Vector3(2, 2, 2));
        
        // Fracture along the smallest dimension usually looks most natural
        const minDim = Math.min(size.x, size.y, size.z);
        let autoAxis = 'Z';
        if (size.x === minDim) autoAxis = 'X';
        if (size.y === minDim) autoAxis = 'Y';

        const autoLayers = minDim < 1.0 ? 1 : Math.max(1, Math.floor(minDim / 2));

        this.params = Object.assign({
            size: size, 
            layers: autoLayers,
            fractureAxis: autoAxis,
            shape: "cube",
            color: config.color || this.materialConfig.color, 
            wireframe: false,
            position: new THREE.Vector3(0, 0, 0),
            map: null
        }, config);

        this.originalColor = new THREE.Color(this.params.color);
        this.currentColor = this.originalColor.clone();
        
        // State containers
        this.fragments = [];
        this.originalMesh = null;
        this.mainBody = null; 
        
        // Snapshot storage for reconstruction animation
        this.originalFragmentStates = new Map(); 
        this.startFragmentStates = new Map();    
        this.mainBodyStartState = null;

        // Lifecycle flags
        this.isReconstructing = false;          
        this.reconstructProgress = 0;
        this.canReconstruct = false;
        this.isRecordingPath = false;

        this.isFractured = false;
        this.isSeparated = false;
        this.isCollapsed = false;
        
        this._collisionCallback = null;
        this._onBodyCollide = this._onBodyCollide.bind(this);

        this.loadedTextures = {};
        const texturePath = this.params.map || this.materialConfig.map;
        if (texturePath) { this._loadTexture(texturePath); }

        this.reset();
    }

    setPBR(enabled) {
        this.usePBR = enabled;
        const meshes = [];
        if (this.originalMesh) meshes.push(this.originalMesh);
        this.fragments.forEach(f => { if(f.mesh) meshes.push(f.mesh); });

        const pbrTypes = ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'displacementMap'];

        meshes.forEach(mesh => {
            let mat = mesh.material;
            if (Array.isArray(mat)) mat = mat[0];

            if (enabled) {
                // Restore textures from cache
                pbrTypes.forEach(type => {
                    const path = this.materialConfig[type];
                    if (path && TextureCache[path]) {
                        const tex = TextureCache[path].clone(); 
                        tex.needsUpdate = true;
                        // Texture tiling needs to scale with object size to maintain resolution density
                        const repeatX = Math.max(1, this.params.size.x / 2); 
                        const repeatY = Math.max(1, this.params.size.y / 2);
                        tex.repeat.set(repeatX, repeatY);
                        mat[type] = tex;
                    }
                });
                
                // Restore material properties
                if (this.materialConfig.renderParams) {
                    if (this.materialConfig.renderParams.roughness !== undefined) 
                        mat.roughness = this.materialConfig.renderParams.roughness;
                    if (this.materialConfig.renderParams.metalness !== undefined) 
                        mat.metalness = this.materialConfig.renderParams.metalness;
                }
            } else {
                // Strip textures for performance mode
                pbrTypes.forEach(type => {
                    mat[type] = null;
                });
                mat.roughness = 0.5; 
                mat.metalness = 0.0;
            }
            mat.needsUpdate = true;
        });
    }

    createMaterials() {
        const matParamsExt = this.materialConfig.renderParams || {};
        const matParamsInt = this.materialConfig.innerParams || {};

        const matExt = new THREE.MeshStandardMaterial(Object.assign({
            color: this.currentColor,
            roughness: 0.8,
            metalness: 0.0,
            wireframe: this.params.wireframe,
            side: THREE.DoubleSide,
        }, matParamsExt));

        // Only inject the stress shader logic if the object is actually breakable
        // Unbreakable objects don't need the uniform overhead, and this prevents WebGL errors
        // about missing uniforms on objects that never initialized them.
        if (this.isBreakable) {
            matExt.userData = {
                uStress: { value: 0.0 },
                uBaseColor: { value: matExt.color.clone() }
            };
            matExt.onBeforeCompile = StressShaderMixin.onBeforeCompile.bind(matExt);
        }

        // Apply initial textures if PBR is active
        const configMap = this.params.map || this.materialConfig.map;
        const mapTypes = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'displacementMap'];

        mapTypes.forEach(type => {
            if (!this.usePBR && type !== 'map') return;

            let path = (type === 'map') ? configMap : this.materialConfig[type];

            if (path && TextureCache[path]) {
                const tex = TextureCache[path].clone(); 
                tex.needsUpdate = true;
                const repeatX = Math.max(1, this.params.size.x / 2); 
                const repeatY = Math.max(1, this.params.size.y / 2);
                tex.repeat.set(repeatX, repeatY);
                
                matExt[type] = tex;

                if (type === 'map') {
                    matExt.color.setHex(0xffffff); // Use pure white so texture color shows true
                }
            }
        });
        
        if (!this.usePBR) {
            matExt.roughness = 0.5;
            matExt.metalness = 0.0;
        }

        // Inner material (exposed when fractured) usually needs to look different (e.g., concrete aggregate)
        const matInt = new THREE.MeshStandardMaterial(Object.assign({
            color: this.materialConfig.innerParams?.color || this.currentColor, 
            roughness: 1.0,
            metalness: 0.0,
            side: THREE.DoubleSide,
        }, matParamsInt));

        return [matExt, matInt];
    }

    _loadTexture(path) { 
        if (!path) return null; 
        if (this.loadedTextures[path]) return this.loadedTextures[path]; 
        
        const t = textureLoader.load(path);
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        this.loadedTextures[path] = t; 
        return t; 
    }

    updateStress(stressRatio) {
        if (this.originalMesh && this.originalMesh.material) {
            const mat = Array.isArray(this.originalMesh.material) ? this.originalMesh.material[0] : this.originalMesh.material;
            
            // Attempting to set uStress on an object that didn't inject the shader
            if (mat.userData && mat.userData.uStress) {
                mat.userData.uStress.value = stressRatio;
            }
        }
    }

    setColor(hexOrColor) {
        const newColor = new THREE.Color(hexOrColor);
        this.currentColor.copy(newColor);
        
        if (this.originalMesh) {
            const mats = Array.isArray(this.originalMesh.material) ? this.originalMesh.material : [this.originalMesh.material];
            if (mats[0]) mats[0].color.copy(newColor);
        }
        
        this.fragments.forEach(f => { 
            if (f.mesh) {
                const mats = Array.isArray(f.mesh.material) ? f.mesh.material : [f.mesh.material];
                if (mats[0]) mats[0].color.copy(newColor);
            } 
        });
    }

    setCollisionCallback(callback) {
        this._collisionCallback = callback;
        if (this.mainBody) {
            this.mainBody.removeEventListener('collide', this._onBodyCollide);
            this.mainBody.addEventListener('collide', this._onBodyCollide);
        }
    }

    activatePhysics() {
        // Transition from Static immovable to Dynamic physics-simulated
        // for standing buildings until they are actually hit.
        if (this.mainBody && this.mainBody.type === this.CANNON.Body.STATIC) {
            this.mainBody.type = this.CANNON.Body.DYNAMIC;
            const vol = this.params.size.x * this.params.size.y * this.params.size.z;
            this.mainBody.mass = vol * this.materialConfig.density; 
            this.mainBody.updateMassProperties();
            this.mainBody.wakeUp();
        }
    }

    _onBodyCollide(e) { 
        if (this._collisionCallback) this._collisionCallback(e); 
    }
  
    createOriginalShape() {
        // Clean up previous state
        if (this.originalMesh) { 
            this.scene.remove(this.originalMesh); 
            this.originalMesh.geometry.dispose(); 
            const mats = Array.isArray(this.originalMesh.material) ? this.originalMesh.material : [this.originalMesh.material];
            mats.forEach(m => m.dispose());
            this.originalMesh = null; 
        }
        
        if (this.mainBody) { 
            this.mainBody.removeEventListener('collide', this._onBodyCollide); 
            this.world.removeBody(this.mainBody); 
            this.mainBody = null; 
        }
        
        let geom;
        const s = this.params.size; 
        
        if (this.params.shape === "sphere") {
            geom = new THREE.SphereGeometry(s.x / 2, 32, 32); 
        } else if (this.params.shape === "cylinder") {
            geom = new THREE.CylinderGeometry(s.x / 2, s.x / 2, s.y, 32); 
        } else {
            geom = new THREE.BoxGeometry(s.x, s.y, s.z);
        }

        const mats = this.createMaterials();
        const mesh = new THREE.Mesh(geom, mats[0]); 
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.position.copy(this.params.position); 
        this.scene.add(mesh);
        this.originalMesh = mesh;
        mesh.userData.fractureObject = this;

        // Cannon.js physics setup
        const halfExtents = new this.CANNON.Vec3(s.x / 2, s.y / 2, s.z / 2);
        const shape = new this.CANNON.Box(halfExtents);
        
        this.mainBody = new this.CANNON.Body({
            mass: 0, // 0 mass = Static body
            type: this.CANNON.Body.STATIC, 
            shape: shape,
            position: new this.CANNON.Vec3(this.params.position.x, this.params.position.y, this.params.position.z)
        });
        
        this.mainBody.allowSleep = true;
        this.world.addBody(this.mainBody);

        if (this._collisionCallback) {
            this.mainBody.addEventListener('collide', this._onBodyCollide);
        }

        return mesh;
    }

    _processGeometryUVs(geometry, finalPosition, rotationX, rotationY) {
        // UV Remapping
        const positions = geometry.attributes.position;
        const uvs = geometry.attributes.uv;
        const count = positions.count;
        const halfSize = new THREE.Vector3().copy(this.params.size).multiplyScalar(0.5);
        const epsilon = 0.05; 
        
        geometry.clearGroups();
        const faceTypes = []; 
        
        for (let i = 0; i < count; i += 3) {
            const vA = new THREE.Vector3().fromBufferAttribute(positions, i);
            // Transform local vertex to world space relative to the object center to check alignment
            const vertWorld = vA.clone().applyEuler(new THREE.Euler(rotationX, rotationY, 0)).add(finalPosition);
            const localPos = new THREE.Vector3().subVectors(vertWorld, this.params.position);
            
            if (this.mainBody) {
                const q = new THREE.Quaternion(this.mainBody.quaternion.x, this.mainBody.quaternion.y, this.mainBody.quaternion.z, this.mainBody.quaternion.w);
                localPos.applyQuaternion(q.invert());
            }
            
            // Check if this face lies on the boundary of the original bounding box
            let isExternal = false;
            if (Math.abs(Math.abs(localPos.x) - halfSize.x) < epsilon) isExternal = true;
            else if (Math.abs(Math.abs(localPos.y) - halfSize.y) < epsilon) isExternal = true;
            else if (Math.abs(Math.abs(localPos.z) - halfSize.z) < epsilon) isExternal = true;
            
            faceTypes.push(isExternal ? 0 : 1);
            
            if (isExternal) {
                // Planar projection for external faces
                for (let k = 0; k < 3; k++) {
                    const v = new THREE.Vector3().fromBufferAttribute(positions, i + k);
                    const vWorld = v.clone().applyEuler(new THREE.Euler(rotationX, rotationY, 0)).add(finalPosition);
                    const lPos = new THREE.Vector3().subVectors(vWorld, this.params.position);
                    
                    if (this.mainBody) {
                        const q = new THREE.Quaternion(this.mainBody.quaternion.x, this.mainBody.quaternion.y, this.mainBody.quaternion.z, this.mainBody.quaternion.w);
                        lPos.applyQuaternion(q.invert());
                    }

                    let u, v_coord;
                    // Determine dominant axis
                    if (Math.abs(Math.abs(lPos.x) - halfSize.x) < epsilon) {
                        u = (lPos.z / this.params.size.z) + 0.5; v_coord = (lPos.y / this.params.size.y) + 0.5;
                    } else if (Math.abs(Math.abs(lPos.y) - halfSize.y) < epsilon) {
                        u = (lPos.x / this.params.size.x) + 0.5; v_coord = (lPos.z / this.params.size.z) + 0.5;
                    } else {
                        u = (lPos.x / this.params.size.x) + 0.5; v_coord = (lPos.y / this.params.size.y) + 0.5;
                    }
                    uvs.setXY(i + k, u, v_coord);
                }
            }
        }
        
        // Group faces by material index 0 = external 1 = internal
        let currentType = faceTypes[0];
        let groupStart = 0;
        for (let i = 1; i < faceTypes.length; i++) {
            if (faceTypes[i] !== currentType) {
                geometry.addGroup(groupStart * 3, (i - groupStart) * 3, currentType);
                currentType = faceTypes[i];
                groupStart = i;
            }
        }
        geometry.addGroup(groupStart * 3, (faceTypes.length - groupStart) * 3, currentType);
        geometry.setAttribute('uv2', geometry.attributes.uv); // Needed for AO
    }

    generateFragments(impactPoint = null, intensity = 1.0) {
        if (typeof Voronoi === 'undefined') { 
            console.error("Voronoi library not found in global scope."); 
            return; 
        }
        
        const { size, layers, fractureAxis } = this.params;
        
        // LOD
        // Objects far away from the camera get significantly fewer shards.
        // This is crucial for maintaining 60FPS when a whole city is shaking.
        let distMultiplier = 1.0;
        if (typeof camera !== 'undefined') {
            const dist = this.params.position.distanceTo(camera.position);
            if (dist > 40) distMultiplier = 0.1; 
            else if (dist > 20) distMultiplier = 0.3;
            else distMultiplier = 1.0;
        }

        let targetSeeds = Math.floor(size.x * size.y * size.z * this.materialConfig.fragmentDensity * distMultiplier);
        if (intensity > 1.0) targetSeeds = Math.floor(targetSeeds * intensity);
        
        const maxLimit = this.materialConfig.id === 'GLASS' ? 200 : 100;
        targetSeeds = Math.max(3, Math.min(maxLimit, targetSeeds)); 
        
        // Increase fragment density near the impact point for realism
        if (impactPoint) targetSeeds = Math.floor(targetSeeds * 1.2);
        
        const centerPos = this.params.position; 
        
        // Cleanup existing shards
        this.fragments.forEach((f) => { 
            if (f.mesh) { 
                this.scene.remove(f.mesh); 
                f.mesh.geometry.dispose(); 
                const mats = Array.isArray(f.mesh.material) ? f.mesh.material : [f.mesh.material];
                mats.forEach(m => m.dispose());
            } 
            if (f.body) this.world.removeBody(f.body); 
        });
        this.fragments = [];
        this.originalFragmentStates.clear();
        
        // Setup Voronoi generation plane
        let p1Size, p2Size, pDepth; 
        let rotationX = 0, rotationY = 0; 
        let impactU = 0, impactV = 0; 
        let hasImpact = false;
        
        if (impactPoint) { 
            hasImpact = true; 
            const localVec = new THREE.Vector3().subVectors(impactPoint, centerPos); 
            // Convert impact to local space
            if (this.mainBody) { 
                const bodyQuat = new THREE.Quaternion(this.mainBody.quaternion.x, this.mainBody.quaternion.y, this.mainBody.quaternion.z, this.mainBody.quaternion.w); 
                localVec.applyQuaternion(bodyQuat.invert()); 
            } 
            switch (fractureAxis.toUpperCase()) { 
                case 'X': impactU = -localVec.z; impactV = localVec.y; break; 
                case 'Y': impactU = localVec.x; impactV = -localVec.z; break; 
                case 'Z': default: impactU = localVec.x; impactV = localVec.y; break; 
            } 
        }
        
        switch (fractureAxis.toUpperCase()) { 
            case 'X': p1Size = size.z; p2Size = size.y; pDepth = size.x; rotationY = Math.PI / 2; break; 
            case 'Y': p1Size = size.x; p2Size = size.z; pDepth = size.y; rotationX = -Math.PI / 2; break; 
            case 'Z': default: p1Size = size.x; p2Size = size.y; pDepth = size.z; break; 
        }

        // Generate Voronoi seeds
        const points = []; 
        for (let i = 0; i < targetSeeds; i++) { 
            if (hasImpact && Math.random() > 0.2) { 
                // Cluster points around impact
                const spread = Math.min(p1Size, p2Size) * 0.2; 
                let px = impactU + (Math.random() - 0.5) * spread; 
                let py = impactV + (Math.random() - 0.5) * spread; 
                px = Math.max(-p1Size/2, Math.min(p1Size/2, px)); 
                py = Math.max(-p2Size/2, Math.min(p2Size/2, py)); 
                points.push({ x: px, y: py }); 
            } else { 
                // Random distribution
                points.push({ x: (Math.random() - 0.5) * p1Size, y: (Math.random() - 0.5) * p2Size }); 
            } 
        }

        const margin = 0.1; 
        const bbox = { xl: -p1Size/2 - margin, xr: p1Size/2 + margin, yt: -p2Size/2 - margin, yb: p2Size/2 + margin }; 
        const voronoi = new Voronoi(); 
        const diagram = voronoi.compute(points, bbox);

        const createRoughShape = (pts) => { 
            const shape = new THREE.Shape(); 
            shape.moveTo(pts[0].x, pts[0].y); 
            for (let i = 1; i <= pts.length; i++) { 
                const curr = pts[i % pts.length]; 
                const prev = pts[i - 1]; 
                const dx = curr.x - prev.x, dy = curr.y - prev.y; 
                const dist = Math.sqrt(dx*dx + dy*dy); 
                // Add jagged edges to make it look like concrete/stone rather than clean laser cuts
                if (dist > 0.2) { 
                    const midX = (prev.x + curr.x) / 2, midY = (prev.y + curr.y) / 2; 
                    const jitter = dist * 0.15 * (Math.random() - 0.5); 
                    const nx = -dy/dist, ny = dx/dist; 
                    shape.lineTo(midX + nx * jitter, midY + ny * jitter); 
                } 
                shape.lineTo(curr.x, curr.y); 
            } 
            return shape; 
        };

        const depthCuts = []; 
        for (let i = 0; i < layers - 1; i++) { 
            depthCuts.push((Math.random() - 0.5) * 0.8 * pDepth); 
        } 
        depthCuts.sort((a, b) => a - b); 
        depthCuts.unshift(-pDepth / 2); 
        depthCuts.push(pDepth / 2);

        const materials = this.createMaterials();

        // Extrude Voronoi cells into 3D meshes
        for (let di = 0; di < depthCuts.length - 1; di++) {
            const dMin = depthCuts[di], dMax = depthCuts[di+1], depth = dMax - dMin, dCenter = (dMin + dMax) / 2; 
            
            diagram.cells.forEach((cell) => {
                const pts = cell.halfedges.map((e) => e.getStartpoint());
                if (pts.length < 3) return;

                const shape2d = createRoughShape(pts);
                shape2d.closePath();
                
                const geom = new THREE.ExtrudeGeometry(shape2d, { depth, bevelEnabled: false, curveSegments: 1 });
                if (geom.attributes.position.count === 0) { geom.dispose(); return; }
                
                geom.computeBoundingBox(); 
                const geomSize = new THREE.Vector3(); 
                geom.boundingBox.getSize(geomSize);
                
                // If a shard is too small, creating a physics body is wasteful.
                // Instead, we convert it into a lightweight particle effect.
                const maxDimension = Math.max(geomSize.x, geomSize.y, geomSize.z);
                if (maxDimension < 0.2) {
                    if (this.particleManager && this.isCollapsed) {
                        const geomCenter = new THREE.Vector3();
                        geom.boundingBox.getCenter(geomCenter);
                        const localOffset = new THREE.Vector3(geomCenter.x, geomCenter.y, 0);
                        localOffset.applyEuler(new THREE.Euler(rotationX, rotationY, 0));
                        if (fractureAxis.toUpperCase() === 'X') localOffset.x += dCenter; 
                        else if (fractureAxis.toUpperCase() === 'Y') localOffset.y += dCenter; 
                        else localOffset.z += dCenter;
                        const worldPos = localOffset.add(centerPos);
                        this.particleManager.spawn(worldPos, 3, geomSize.x, this.currentColor);
                    }
                    geom.dispose();
                    return; 
                }

                // Center geometry logic
                const geomCenter = new THREE.Vector3(); 
                geom.boundingBox.getCenter(geomCenter); 
                geom.translate(-geomCenter.x, -geomCenter.y, -geomCenter.z); 
                
                // Calculate final world transform
                const localOffset = new THREE.Vector3(geomCenter.x, geomCenter.y, 0);
                const euler = new THREE.Euler(rotationX, rotationY, 0);
                localOffset.applyEuler(euler);
                
                if (fractureAxis.toUpperCase() === 'X') localOffset.x += dCenter; 
                else if (fractureAxis.toUpperCase() === 'Y') localOffset.y += dCenter; 
                else localOffset.z += dCenter;
                
                const finalPosition = localOffset.add(centerPos);
                
                this._processGeometryUVs(geom, finalPosition, rotationX, rotationY);
                
                const mesh = new THREE.Mesh(geom, materials);
                mesh.castShadow = true; 
                mesh.receiveShadow = true;
                mesh.rotation.x = rotationX; 
                mesh.rotation.y = rotationY; 
                mesh.position.copy(finalPosition);
                
                // Scale down visually slightly to prevent Z-fighting between touching shards
                const scaleVisual = 0.98; 
                mesh.scale.set(scaleVisual, scaleVisual, scaleVisual);
                
                this.scene.add(mesh); 
                mesh.visible = false; 
                mesh.userData.fractureObject = this;

                // Physics Body setup
                const scalePhysics = 0.98; 
                const halfExtents = new this.CANNON.Vec3((geomSize.x/2)*scalePhysics, (geomSize.y/2)*scalePhysics, (geomSize.z/2)*scalePhysics);
                const shapeBox = new this.CANNON.Box(halfExtents);
                const bodyQuaternion = new this.CANNON.Quaternion(); 
                bodyQuaternion.setFromEuler(mesh.rotation.x, mesh.rotation.y, mesh.rotation.z);
                const bodyPosition = new this.CANNON.Vec3(mesh.position.x, mesh.position.y, mesh.position.z);
                
                const vol = geomSize.x * geomSize.y * geomSize.z; 
                let realMass = vol * this.materialConfig.density; 
                // Clamp minimum mass so small pieces don't behave erratically
                const clampedMass = Math.max(5.0, realMass);
                
                const body = new this.CANNON.Body({ 
                    mass: clampedMass, 
                    type: this.CANNON.Body.DYNAMIC, 
                    shape: shapeBox, 
                    position: bodyPosition, 
                    quaternion: bodyQuaternion 
                });
                
                // Aggressive sleep settings to help physics engine settle down quickly
                body.allowSleep = true; 
                body.sleepSpeedLimit = 1.0; 
                body.sleepTimeLimit = 0.5; 
                body.linearDamping = 0.5; 
                body.angularDamping = 0.5;
                
                this.fragments.push({ mesh, body, initialPos: bodyPosition.clone(), initialQuat: bodyQuaternion.clone() }); 
                
                // Save state for potential reconstruction later
                this.originalFragmentStates.set(body, { 
                    position: bodyPosition.clone(), 
                    quaternion: bodyQuaternion.clone(), 
                    meshPos: mesh.position.clone(), 
                    meshQuat: mesh.quaternion.clone() 
                });
            });
        }
        this.isFractured = true;
        this.canReconstruct = true;
    }

    collapse(impactPoint = null, intensity = 1.0) {
        if (this.isCollapsed) return;
        this.isCollapsed = true;
        
        // Spawn debris particles
        if (this.particleManager) {
            const count = Math.max(10, Math.floor(this.params.size.x * this.params.size.y * 5));
            this.particleManager.spawn(this.params.position, count, this.params.size.x, this.currentColor);
            if (impactPoint) {
                this.particleManager.spawn(impactPoint, 15, 0.5, this.currentColor);
            }
        }

        // Capture current state of the main body before swapping
        const currentBodyPos = new this.CANNON.Vec3();
        const currentBodyQuat = new this.CANNON.Quaternion();
        let hasMainBody = false;
        
        if (this.mainBody) {
            currentBodyPos.copy(this.mainBody.position);
            currentBodyQuat.copy(this.mainBody.quaternion);
            hasMainBody = true;
            
            this.mainBody.removeEventListener('collide', this._onBodyCollide); 
            // Disable collision immediately to prevent overlap glitches during swap
            this.mainBody.collisionFilterMask = 0; 
            this.mainBody.collisionFilterGroup = 0;
            const bodyToRemove = this.mainBody;
            setTimeout(() => { if (this.world && bodyToRemove) this.world.removeBody(bodyToRemove); }, 0);
            this.mainBody = null;
        }
        
        if (this.originalMesh) {
            this.scene.remove(this.originalMesh);
            this.originalMesh.geometry.dispose();
            const mats = Array.isArray(this.originalMesh.material) ? this.originalMesh.material : [this.originalMesh.material];
            mats.forEach(m => m.dispose());
            this.originalMesh = null;
        }

        // If fragments weren't pre-generated, do it now
        if (this.fragments.length === 0 || impactPoint) {
            this.generateFragments(impactPoint, intensity);
        }

        // Move generated fragments to where the main body actually was
        if (hasMainBody) {
            const initialCenter = new this.CANNON.Vec3(this.params.position.x, this.params.position.y, this.params.position.z);
            this.fragments.forEach(f => {
                const localOffset = f.initialPos.vsub(initialCenter);
                const rotatedOffset = currentBodyQuat.vmult(localOffset);
                const finalPos = currentBodyPos.vadd(rotatedOffset);
                const finalQuat = currentBodyQuat.mult(f.initialQuat);
                
                f.body.position.copy(finalPos);
                f.body.quaternion.copy(finalQuat);
                f.mesh.position.copy(finalPos);
                f.mesh.quaternion.copy(finalQuat);
            });
        }
        
        this.isRecordingPath = true; 
        this.reconstructPath = new Map(); 
        this.pathRecordingStartTime = performance.now() / 1000;

        // Activate fragments
        this.fragments.forEach((f) => {
            f.mesh.visible = true;
            if (this.world.bodies.indexOf(f.body) === -1) { this.world.addBody(f.body); }
            
            f.body.type = this.CANNON.Body.DYNAMIC; 
            f.body.updateMassProperties(); 
            f.body.wakeUp();
            f.body.velocity.set(0, 0, 0); 
            
            // Add a small random impulse so they don't just stack perfectly
            let impulse = new this.CANNON.Vec3((Math.random()-0.5)*0.05, (Math.random()-0.5)*0.05, (Math.random()-0.5)*0.05);
            
            // Explosive force from impact point
            if (impactPoint) {
                const fragPos = new THREE.Vector3(f.body.position.x, f.body.position.y, f.body.position.z);
                const dist = fragPos.distanceTo(impactPoint);
                if (dist < 1.5) {
                   const dir = new this.CANNON.Vec3().copy(f.body.position).vsub(new this.CANNON.Vec3(impactPoint.x, impactPoint.y, impactPoint.z));
                   dir.normalize();
                   const crumbleForce = 0.2 * intensity * f.body.mass;
                   impulse = impulse.vadd(dir.scale(crumbleForce)); 
                }
            }
            f.body.applyImpulse(impulse, f.body.position);
        });
        
        this.isReconstructing = false;
    }
  
    separate() { 
        // Exploded View Debug Mode
        if (this.isSeparated || this.isCollapsed) return; 
        
        if (this.originalMesh) { 
            this.scene.remove(this.originalMesh); 
            this.originalMesh.geometry.dispose(); 
            const mats = Array.isArray(this.originalMesh.material) ? this.originalMesh.material : [this.originalMesh.material];
            mats.forEach(m => m.dispose());
            this.originalMesh = null; 
        } 
        if (this.mainBody) { 
            this.world.removeBody(this.mainBody); 
            this.mainBody = null; 
        } 
        if (this.fragments.length === 0) this.generateFragments(); 
        
        const { size, layers } = this.params; 
        const maxDim = Math.max(size.x, size.y, size.z); 
        const outward = 0.5 * (maxDim / Math.max(1, layers)); 
        
        this.fragments.forEach((f) => { 
            f.mesh.visible = true; 
            if (this.world.bodies.indexOf(f.body) === -1) this.world.addBody(f.body); 
            
            const p = f.body.position; 
            const dir = new this.CANNON.Vec3(p.x - this.params.position.x, p.y - this.params.position.y, p.z - this.params.position.z); 
            if (dir.lengthSquared() < 1e-6) dir.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5); 
            dir.normalize(); 
            
            f.body.position = f.body.position.vadd(dir.scale(outward)); 
            f.body.type = this.CANNON.Body.STATIC; // Float in air
            f.body.mass = 0; 
            f.body.updateMassProperties(); 
            f.mesh.position.copy(f.body.position); 
        }); 
        
        this.isSeparated = true; 
        this.isReconstructing = false; 
        this.canReconstruct = false; 
    }
  
    reset() { 
        this.currentColor.copy(this.originalColor); 
        
        this.fragments.forEach((f) => { 
            if (f.mesh) { 
                this.scene.remove(f.mesh); 
                f.mesh.geometry.dispose(); 
                const mats = Array.isArray(f.mesh.material) ? f.mesh.material : [f.mesh.material];
                mats.forEach(m => m.dispose());
            } 
            if (f.body && this.world) this.world.removeBody(f.body); 
        }); 
        this.fragments = []; 
        
        this.createOriginalShape(); 
        
        this.isSeparated = false; 
        this.isCollapsed = false; 
        this.isFractured = false; 
        this.canReconstruct = false; 
        this.isReconstructing = false; 
        this.originalFragmentStates.clear(); 
        this.mainBodyStartState = null;
    }

    reconstruct() {
        if (!this.isFractured && !this.mainBody) return;
        if (this.isReconstructing) return;
        
        this.isReconstructing = true;
        this.reconstructProgress = 0;
        
        if (this.isFractured) {
            this.fragments.forEach((f) => {
                // Record where the debris is currently sitting on the floor
                this.startFragmentStates.set(f.body, {
                    position: f.mesh.position.clone(),
                    quaternion: f.mesh.quaternion.clone()
                });
                // Remove physics body so we can manually animate the mesh position
                if (f.body && this.world) {
                    this.world.removeBody(f.body);
                }
                f.mesh.visible = true;
            });
        } 
        else if (this.mainBody && this.mainBody.type === this.CANNON.Body.DYNAMIC) {
             this.mainBodyStartState = {
                position: this.originalMesh.position.clone(),
                quaternion: this.originalMesh.quaternion.clone()
            };
            this.world.removeBody(this.mainBody);
        }
    }

    update() {
        const currentTime = performance.now() / 1000;
        
        if (this.originalMesh) {
            const mat = Array.isArray(this.originalMesh.material) ? this.originalMesh.material[0] : this.originalMesh.material;
            // Pass time to shader for potential effects
            if (mat.userData && mat.userData.uTime) {
                mat.userData.uTime.value = currentTime;
            }
        }

        // Sync main body physics to mesh if intact and moving
        if (!this.isReconstructing && !this.isFractured && this.mainBody && this.originalMesh) { 
            if (this.mainBody.type === this.CANNON.Body.DYNAMIC) { 
                this.originalMesh.position.copy(this.mainBody.position); 
                this.originalMesh.quaternion.copy(this.mainBody.quaternion); 
            } 
        }

        // Handle reconstruction animation
        if (this.isReconstructing) {
            this.reconstructProgress += 0.015; // Speed of time reversal
            
            // Finish reconstruction
            if (this.reconstructProgress >= 0.8) {
                this.reconstructProgress = 1.0;
                this.isReconstructing = false;
                this.reset(); 
                return; 
            }
            
            // Cubic easing for a satisfying "snap" effect
            const t = 1.0 - Math.pow(1.0 - this.reconstructProgress, 3);
            
            if (this.isFractured) {
                this.fragments.forEach((f) => {
                    const start = this.startFragmentStates.get(f.body);
                    const end = this.originalFragmentStates.get(f.body);
                    const targetPos = end ? (end.meshPos || end.position) : null;
                    const targetQuat = end ? (end.meshQuat || end.quaternion) : null;
                    
                    if (start && targetPos && f.mesh) {
                        f.mesh.position.copy(start.position);
                        f.mesh.position.lerp(targetPos, t);
                        f.mesh.quaternion.copy(start.quaternion);
                        f.mesh.quaternion.slerp(targetQuat, t);
                    }
                });
            } 
            else if (this.originalMesh && this.mainBodyStartState) {
                this.originalMesh.position.copy(this.mainBodyStartState.position);
                this.originalMesh.position.lerp(this.params.position, t);
                this.originalMesh.quaternion.copy(this.mainBodyStartState.quaternion);
                this.originalMesh.quaternion.slerp(new THREE.Quaternion(0, 0, 0, 1), t);
            }
        } else {
            // Normal fragment physics update
            for (let i = this.fragments.length - 1; i >= 0; i--) {
                const f = this.fragments[i];
                if (!f.body) continue;
                
                // Cleanup
                if (f.body.position.y < -10) {
                    if (f.mesh) {
                        this.scene.remove(f.mesh);
                        f.mesh.geometry.dispose();
                    }
                    this.world.removeBody(f.body);
                    this.fragments.splice(i, 1);
                    continue;
                }
                
                // Sync graphics to physics
                if (f.mesh.visible && this.world.bodies.indexOf(f.body) !== -1) {
                    f.mesh.position.copy(f.body.position);
                    f.mesh.quaternion.copy(f.body.quaternion);
                }
            }
        }
    }
}

export { FractureObject };