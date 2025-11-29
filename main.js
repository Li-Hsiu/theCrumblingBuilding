import * as THREE from './libs/three.module.js';
import { OrbitControls } from './libs/OrbitControls.js';
import * as CANNON from './libs/cannon-es.js';
import Stats from './libs/Stats.min.js';
import { FractureObject } from './FractureObject.js';
import { WorldManager } from './WorldManager.js';
import { HouseAssembly } from './HouseAssembly.js';
import { getHouseBlueprint } from './Blueprint.js';
import { preloadMaterials } from './Material.js';
import { ParticleManager } from './ParticleManager.js';
import { RGBELoader } from './libs/RGBELoader.js';

let camera, scene, renderer, controls;
let worldManager;
let particleManager;
const gui = new dat.GUI();
const clock = new THREE.Clock();
const stats = new Stats();

// Performance monitoring
document.body.appendChild(stats.dom);

// Simulation State
let allBuildingNodes = [];
let lampLight = null;
let savedEnvironmentMap = null; // Caching HDRI to toggle PBR without reloading
let loadingScreen;

// Input handling
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const activeKeys = new Set();
let currentQuakeStrength = 0;

// Configuration params - exposed to GUI
const params = {
    visualization: 'None',      // Modes: None, Stress (force), Resistance (structural integrity)
    blastStrength: 100,         // Impulse magnitude for click interactions
    earthquakeForce: 5,         // Base scaling factor for quake noise
    smoothness: 0.05,           // Lerp factor for earthquake ramp-up
    visualShakeScale: 0.3,      // Intensity of camera jitter
    enableShake: true,
    enablePBR: true,
    usePBRMaps: true
};

// Color palettes for visualization modes
const COLOR_STATIC = new THREE.Color(0x00008B);
const COLOR_DYNAMIC_SAFE = new THREE.Color(0x00ff00);
const COLOR_DYNAMIC_CRIT = new THREE.Color(0xff0000);
const COLOR_WEAK = new THREE.Color(0x00FFFF);
const COLOR_STRONG = new THREE.Color(0xFF00FF);
const tempColor = new THREE.Color();

function init() {
    // Simple overlay to hide the scene construction phase
    loadingScreen = document.createElement('div');
    Object.assign(loadingScreen.style, {
        position: 'absolute', top: '0', left: '0', width: '100%', height: '100%',
        background: '#000', color: '#fff', display: 'flex',
        justifyContent: 'center', alignItems: 'center', fontSize: '2em', zIndex: '9999'
    });
    loadingScreen.innerHTML = 'Loading Simulation...';
    document.body.appendChild(loadingScreen);

    // Renderer setup: ACESFilmic is crucial here for proper HDR lighting fallout
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    document.body.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x333333);

    // Camera positioning optimized for the initial house view
    camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 2000);
    camera.position.set(15, 10, 15);
    camera.lookAt(0, 10, 0);

    // Controls restrictions to prevent clipping through the ground plane
    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(2, 2.5, 1.5);
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.minDistance = 2.0;
    controls.maxDistance = 60.0;
    controls.update();

    // Physics and Particle systems
    particleManager = new ParticleManager(scene);
    worldManager = new WorldManager(scene, CANNON, FractureObject, particleManager);

    // Asset Loading Manager
    const manager = new THREE.LoadingManager();

    manager.onLoad = function() {
        console.log('Asset loading complete. Initializing scene...');
        loadingScreen.style.display = 'none';

        setupScene();
        setupGUI();
        setupInteraction();

        render();
    };

    manager.onProgress = function(url, itemsLoaded, itemsTotal) {
        const fileName = url.split('/').pop();
        loadingScreen.innerHTML = `Loading... ${Math.round(itemsLoaded / itemsTotal * 100)}%<br><span style="font-size:0.5em; color:#888">${fileName}</span>`;
    };

    // Load HDRI for realistic reflections
    new RGBELoader(manager).load('./textures/environment.hdr', function(texture) {
        texture.mapping = THREE.EquirectangularReflectionMapping;
        savedEnvironmentMap = texture;

        if (params.enablePBR) {
            scene.environment = texture;
            scene.background = texture;
        }
    });

    preloadMaterials(manager);

    window.addEventListener('resize', onWindowResize);
}

function setupScene() {
    // Generate building structure from blueprint data
    const houseAssembly = new HouseAssembly(worldManager, new THREE.Vector3(0, 0, 0));
    const blueprint = getHouseBlueprint();
    houseAssembly.buildFromBlueprint(blueprint);
    allBuildingNodes.push(...houseAssembly.allNodesList);

    // Reset lighting state
    if (lampLight) {
        scene.remove(lampLight);
        lampLight = null;
    }
    window.sceneLamps = [];

    // Parse nodes to attach dynamic lights to specific "lamp" geometry
    allBuildingNodes.forEach(node => {
        if (node.name && node.name.toLowerCase().includes('lamp')) {
            const light = new THREE.PointLight(0xffcc77, 50, 15);
            light.decay = 2;
            light.castShadow = true;
            
            // Tuning shadow map for small detail preservation
            light.shadow.mapSize.width = 1024;
            light.shadow.mapSize.height = 1024;
            light.shadow.bias = -0.0001;
            light.shadow.normalBias = 0.05;
            light.shadow.radius = 2;
            scene.add(light);

            // Visual representation of the bulb
            const bulbGeo = new THREE.SphereGeometry(0.05, 16, 16);
            const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffcc77 });
            const bulbMesh = new THREE.Mesh(bulbGeo, bulbMat);
            scene.add(bulbMesh);

            window.sceneLamps.push({ node: node, light: light, bulb: bulbMesh });
        }
    });
}

function setupGUI() {
    const folder = gui.addFolder('Simulation Control');

    folder.add(params, 'visualization', ['None', 'Stress', 'Resistance'])
        .name('View Mode')
        .onChange(updateVisuals);
    
    folder.add(params, 'blastStrength', 1, 300).name('Click Blast Power');
    folder.add(params, 'earthquakeForce', 1, 10).name('Base Force Unit');
    folder.add(params, 'smoothness', 0.01, 0.05).name('Ramp Up Speed');

    folder.add(params, 'enablePBR').name('Enable HDRI').onChange((value) => {
        if (value && savedEnvironmentMap) {
            scene.environment = savedEnvironmentMap;
            scene.background = savedEnvironmentMap;
        } else {
            scene.environment = null;
            scene.background = new THREE.Color(0x888888);
        }
    });

    // Toggle PBR maps on materials for performance comparison
    folder.add(params, 'usePBRMaps').name('Use PBR Maps').onChange((value) => {
        allBuildingNodes.forEach(node => {
            if (node.object && node.object.setPBR) {
                node.object.setPBR(value);
            }
        });
    });

    folder.add(params, 'enableShake').name('Camera Shake');
    folder.add(params, 'visualShakeScale', 0.0, 1.0).name('Shake Intensity');

    // WorldManager debugging exposed
    folder.add(worldManager.globalParams, 'totalFragments').name('Total Fragments').listen();
    folder.add(worldManager.globalParams, 'reconstructAll').name('RECONSTRUCT');
    folder.add({ reset: resetScene }, 'reset').name('RESET SCENE');

    folder.open();
}

function setupInteraction() {
    window.addEventListener('click', onMouseClick, false);

    // Tracking active keys for continuous earthquake generation
    window.addEventListener('keydown', (e) => {
        if (e.repeat) return;
        activeKeys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
        activeKeys.delete(e.code);
    });
}

function onMouseClick(event) {
    // Ignore clicks on GUI controls
    if (event.target.closest('.dg')) return;

    // Normalize coordinates for raycasting
    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

    raycaster.setFromCamera(mouse, camera);
    const intersects = raycaster.intersectObjects(scene.children);

    for (let i = 0; i < intersects.length; i++) {
        const obj = intersects[i].object;
        
        // Only interact with objects registered in the fracture system
        if (obj.userData.fractureObject) {
            const fractureObj = obj.userData.fractureObject;
            const point = intersects[i].point;
            
            // Calculate normal to apply force inward/outward correctly
            const normal = intersects[i].face.normal.clone()
                .applyQuaternion(obj.quaternion)
                .normalize()
                .negate();
                
            applyBlast(fractureObj, point, normal);
            return; // Hit first valid object only
        }
    }
}

function applyBlast(fractureObj, point, direction) {
    // Flatten the Y vector slightly to prevent pieces from just shooting straight up
    const forceVec = new CANNON.Vec3(direction.x, direction.y, direction.z).scale(params.blastStrength * 1);
    forceVec.y /= 10;
    
    const worldPoint = new CANNON.Vec3(point.x, point.y, point.z);

    if (fractureObj.mainBody) {
        // Object is intact
        fractureObj.mainBody.applyImpulse(forceVec, worldPoint);
    } else {
        // Object is already fractured, apply force to nearby shards
        fractureObj.fragments.forEach(f => {
            const dist = f.body.position.distanceTo(worldPoint);
            // Impact radius check
            if (dist < 3) {
                f.body.applyImpulse(forceVec, worldPoint);
            }
        });
    }

    // Propagate impact data to the node logic for stress calculation
    const node = allBuildingNodes.find(n => n.object === fractureObj);
    if (node) {
        node.receiveImpact(params.blastStrength, point, direction);
    }
}

function updateEarthquake(dt) {
    // Calculate target intensity based on how many keys are held down
    let targetStrength = 0;
    const keyCount = activeKeys.size;
    
    if (keyCount > 0) {
        const baseMultiplier = 2.0;
        const stepMultiplier = 1.0;
        const multiplier = baseMultiplier + (keyCount - 1) * stepMultiplier;
        targetStrength = params.earthquakeForce * multiplier;
    }

    // Smooth transition
    let lerpSpeed = params.smoothness;
    if (targetStrength < currentQuakeStrength) lerpSpeed = params.smoothness * 10.0;
    
    currentQuakeStrength += (targetStrength - currentQuakeStrength) * (lerpSpeed * 60 * dt);

    // Cutoff threshold to save performance
    if (currentQuakeStrength < 0.1) {
        currentQuakeStrength = 0;
        return;
    }

    const quakeDir = new THREE.Vector3(0, 1, 0);

    allBuildingNodes.forEach(node => {
        // Only apply heavy physics checks to objects near the ground
        let bottomY = 0;
        let sizeY = node.object.params.size.y;

        if (node.object.mainBody) {
            bottomY = node.object.mainBody.position.y - (sizeY / 2);
        } else if (node.object.originalMesh) {
            bottomY = node.object.originalMesh.position.y - (sizeY / 2);
        }

        if (bottomY > 0.5) return; // Skip objects floating or high up

        if (node.isFractured) {
            // Jitter fractured pieces
            node.object.fragments.forEach(frag => {
                if (frag.body.position.y < 1.0) {
                    const shakeForce = new CANNON.Vec3(
                        (Math.random() - 0.5) * 2,
                        (Math.random() * 2) + 1, // Bias upwards
                        (Math.random() - 0.5) * 2
                    ).scale(currentQuakeStrength * 0.005 * frag.body.mass);
                    
                    frag.body.applyForce(shakeForce, frag.body.position);
                }
            });
        } else {
            // Apply stress damage to intact structures over time
            const damagePerSecond = currentQuakeStrength * 60;
            const damage = damagePerSecond * dt;
            
            let bottomPoint = null;
            if (node.object.mainBody) {
                bottomPoint = new THREE.Vector3().copy(node.object.mainBody.position);
                bottomPoint.y -= sizeY / 2;
            }

            node.receiveImpact(damage, bottomPoint, quakeDir);

            // Occasional jump force for intact dynamic bodies to simulate ground shock
            if (node.isDynamic && node.object.mainBody) {
                const jumpForce = new CANNON.Vec3(
                    (Math.random() - 0.5) * 5,
                    Math.random() * 15,
                    (Math.random() - 0.5) * 5
                ).scale(currentQuakeStrength * node.object.mainBody.mass * 0.15);
                
                node.object.mainBody.applyForce(jumpForce, node.object.mainBody.position);
            }
        }
    });
}

function applyCameraShake() {
    if (params.enableShake && currentQuakeStrength > 0.1) {
        const magnitude = currentQuakeStrength * params.visualShakeScale * 0.1;
        camera.position.x += (Math.random() - 0.5) * magnitude;
        camera.position.y += (Math.random() - 0.5) * magnitude;
        camera.position.z += (Math.random() - 0.5) * magnitude;
    }
}

function updateLampPosition() {
    if (!window.sceneLamps) return;

    window.sceneLamps.forEach(item => {
        const node = item.node;
        const light = item.light;
        const bulb = item.bulb;
        let pos;

        if (node.isFractured) {
            // If broken, attach light to the first major fragment and flicker
            if (node.object.fragments.length > 0) {
                pos = node.object.fragments[0].mesh.position;
                const flicker = Math.sin(Date.now() * 0.02) * 0.5 + 0.5;
                light.intensity = 10 * flicker;
                bulb.material.color.setScalar(flicker);
            } else {
                light.intensity = 0;
                bulb.visible = false;
            }
        } else {
            // If intact, follow main body
            if (node.object.mainBody) {
                pos = node.object.mainBody.position;
            } else if (node.object.originalMesh) {
                pos = node.object.originalMesh.position;
            }
            light.intensity = 10;
            bulb.visible = true;
            bulb.material.color.setHex(0xffcc77);
        }

        if (pos) {
            // Offset light slightly above the physical object
            const lightPos = new THREE.Vector3(pos.x, pos.y + 0.3, pos.z);
            light.position.copy(lightPos);
            if (bulb) bulb.position.copy(lightPos);
        }
    });
}

function updateVisuals() {
    const mode = params.visualization;

    if (mode === 'None') {
        allBuildingNodes.forEach(node => {
            node.object.setColor(node.object.originalColor);
        });
        return;
    }

    if (mode === 'Resistance') {
        // Visualize max structural integrity
        let maxRes = 1;
        allBuildingNodes.forEach(n => {
            if (n.impactResistanceForFracture > maxRes) maxRes = n.impactResistanceForFracture;
        });
        allBuildingNodes.forEach(node => {
            const t = node.impactResistanceForFracture / maxRes;
            tempColor.copy(COLOR_WEAK).lerp(COLOR_STRONG, t);
            node.object.setColor(tempColor);
        });
        return;
    }

    if (mode === 'Stress') {
        // Visualize current accumulated damage/stress
        allBuildingNodes.forEach(node => {
            if (node.isFractured) {
                node.object.setColor(COLOR_DYNAMIC_CRIT);
                return;
            }
            if (!node.isDynamic) {
                node.object.setColor(COLOR_STATIC);
                return;
            }
            const current = node.currentReceivedImpact;
            const max = node.impactResistanceForFracture;
            let t = current / max;
            t = Math.min(Math.max(t, 0), 1);
            
            tempColor.copy(COLOR_DYNAMIC_SAFE).lerp(COLOR_DYNAMIC_CRIT, t);
            node.object.setColor(tempColor);
        });
    }
}

function resetScene() {
    worldManager.resetAllObjects();
    if (particleManager) {
        particleManager.reset();
    }
    allBuildingNodes.forEach(node => node.reset());
    activeKeys.clear();
    currentQuakeStrength = 0;
}

function update() {
    stats.begin();
    const dt = clock.getDelta();

    if (worldManager) worldManager.update(dt);
    if (particleManager) particleManager.update(dt);

    allBuildingNodes.forEach(node => node.update(dt));
    
    updateEarthquake(dt);
    updateLampPosition();
    updateVisuals();
    
    controls.update();
    applyCameraShake();

    renderer.render(scene, camera);
    stats.end();
}

function render() {
    renderer.setAnimationLoop(update);
}

function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}

// Start
init();