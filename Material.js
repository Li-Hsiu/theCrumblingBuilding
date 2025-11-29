import * as THREE from './libs/three.module.js';

const TEX_PATH = './textures/';
export const TextureCache = {};

// Standard PBR texture slots we check for
const MAP_TYPES = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'displacementMap'];

export const MaterialLibrary = {
    DEFAULT: {
        id: 'DEFAULT',
        strength: 1.0,
        density: 1.0,
        fragmentDensity: 1.0,
        color: 0xcccccc,
        renderParams: { roughness: 0.8, metalness: 0.1 },
        innerParams: { color: 0xaaaaaa, roughness: 1.0, metalness: 0.0 }
    },

    // Structural Concrete
    // Used for columns, beams, and main load-bearing walls.
    CONCRETE: {
        id: 'CONCRETE',
        strength: 3.0, 
        density: 2.5,  
        fragmentDensity: 0.2, // Concrete breaks into chunks, not fine powder
        color: 0x808080,
        map:             TEX_PATH + 'concrete/concrete_diff.jpg',
        aoMap:           TEX_PATH + 'concrete/concrete_ao.jpg',
        normalMap:       TEX_PATH + 'concrete/concrete_nor.jpg',
        roughnessMap:    TEX_PATH + 'concrete/concrete_rough.jpg',
        metalnessMap:    TEX_PATH + 'concrete/concrete_met.jpg',
        
        renderParams: { 
            roughness: 1.0, 
            metalness: 0.0, // Concrete is dielectric
            // Aggressive normal scaling to make the texture pop under dynamic lights
            normalScale: new THREE.Vector2(2.5, 2.5), 
            aoMapIntensity: 1.5 // Deepen the cracks
        },
        innerParams: { color: 0x555555, roughness: 1.0, metalness: 0.0 }
    },
    
    // Brick / Stone Masonry
    // Used for the foundation and first-floor exterior walls.
    STONE: {
        id: 'STONE',
        strength: 2.0,
        density: 2.4,
        fragmentDensity: 0.4,
        color: 0xA0522D, // Fallback brick-red
        map:          TEX_PATH + 'bricks/bricks_diff.jpg',
        normalMap:    TEX_PATH + 'bricks/bricks_nor.jpg', 
        roughnessMap: TEX_PATH + 'bricks/bricks_rough.jpg',
        aoMap:        TEX_PATH + 'bricks/bricks_ao.jpg',
        
        renderParams: { 
            roughness: 1.0, 
            metalness: 0.0, 
            // Very high normal scale to simulate individual bricks sticking out
            normalScale: new THREE.Vector2(4.0, 4.0) 
        },
        innerParams: { color: 0x8B4513, roughness: 1.0, metalness: 0.0 }
    },

    // Wood / Timber
    // Used for flooring and the second-floor lightweight structure.
    WOOD: {
        id: 'WOOD',
        strength: 1.5,
        density: 0.6, // Floats/lightweight
        fragmentDensity: 2.0, // Splinters into many pieces
        color: 0x8B4513,
        map:             TEX_PATH + 'wood/wood_diff.jpg',
        normalMap:       TEX_PATH + 'wood/wood_nor.jpg', 
        roughnessMap:    TEX_PATH + 'wood/wood_rough.jpg',
        displacementMap: TEX_PATH + 'wood/wood_disp.jpg',
        
        renderParams: { 
            roughness: 1.0, 
            metalness: 0.0, 
            normalScale: new THREE.Vector2(1.5, 1.5), // Emphasize grain
            displacementScale: 0.02, 
            displacementBias: -0.01 
        },
        innerParams: { color: 0xDEB887, roughness: 0.8, metalness: 0.0 }
    },

    // Soft Furnishings (Sofa, Bed)
    FABRIC: {
        id: 'FABRIC',
        strength: 0.2, // Very weak structural integrity
        density: 0.5,
        fragmentDensity: 0.5,
        color: 0xDDDDDD,
        map:          TEX_PATH + 'fabric/fabric_diff.jpg',
        normalMap:    TEX_PATH + 'fabric/fabric_nor.jpg',
        roughnessMap: TEX_PATH + 'fabric/fabric_rough.jpg',
        renderParams: { roughness: 1.0, metalness: 0.0, normalScale: new THREE.Vector2(1, 1) },
        innerParams: { color: 0xEEEEEE, roughness: 1.0, metalness: 0.0 }
    },

    // Roofing Tiles
    ROOFING: {
        id: 'ROOFING',
        strength: 1.5,
        density: 1.8,
        fragmentDensity: 2.0,
        color: 0x8B4513,
        map:          TEX_PATH + 'roof/roof_diff.jpg',
        normalMap:    TEX_PATH + 'roof/roof_nor.jpg',
        roughnessMap: TEX_PATH + 'roof/roof_rough.jpg',
        aoMap:        TEX_PATH + 'roof/roof_ao.jpg',
        renderParams: { roughness: 0.9, metalness: 0.0, normalScale: new THREE.Vector2(2, 2) },
        innerParams: { color: 0x553311, roughness: 1.0, metalness: 0.0 }
    },

    // Polished Marble (Jacuzzi)
    MARBLE: {
        id: 'MARBLE',
        strength: 3.5,
        density: 2.7,
        fragmentDensity: 0.3,
        color: 0xFFFFFF,
        map:          TEX_PATH + 'marble/marble_diff.jpg',
        normalMap:    TEX_PATH + 'marble/marble_nor.jpg',
        roughnessMap: TEX_PATH + 'marble/marble_rough.jpg',
        renderParams: { roughness: 0.1, metalness: 0.0 }, // Low roughness = shiny
        innerParams: { color: 0xFFFFFF, roughness: 0.5, metalness: 0.0 }
    },

    // Exterior Paving
    PAVING: {
        id: 'PAVING',
        strength: 4.0,
        density: 2.5,
        fragmentDensity: 0.5,
        color: 0x555555,
        map:          TEX_PATH + 'paving/paving_diff.jpg',
        normalMap:    TEX_PATH + 'paving/paving_nor.jpg',
        roughnessMap: TEX_PATH + 'paving/paving_rough.jpg',
        aoMap:        TEX_PATH + 'paving/paving_ao.jpg',
        renderParams: { roughness: 0.8, metalness: 0.0, normalScale: new THREE.Vector2(3, 3) },
        innerParams: { color: 0x444444, roughness: 1.0, metalness: 0.0 }
    },

    // Glass Panes / Railings
    GLASS: {
        id: 'GLASS',
        strength: 0.5,
        density: 2.5,
        fragmentDensity: 10.0, // Shatters into many tiny shards
        color: 0x88CCFF, 
        renderParams: { roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.4, side: THREE.DoubleSide },
        innerParams: { color: 0xccffff, roughness: 0.2, metalness: 0.0, transparent: true, opacity: 0.6 }
    },
    
    // Steel Frames / Legs
    STEEL: { 
        id: 'STEEL',
        strength: 5.0,
        density: 7.8,
        fragmentDensity: 0.5,
        color: 0x333333,
        renderParams: { roughness: 0.4, metalness: 0.9 }, 
        innerParams: { color: 0x444444, roughness: 0.5, metalness: 0.5 }
    }
};

export function getMaterialConfig(type) {
    return MaterialLibrary[type] || MaterialLibrary['DEFAULT'];
}

export function preloadMaterials(loadingManager) {
    const loader = new THREE.TextureLoader(loadingManager);
    
    for (const key in MaterialLibrary) {
        const matConfig = MaterialLibrary[key];
        
        MAP_TYPES.forEach(mapType => {
            if (matConfig[mapType]) {
                const path = matConfig[mapType];
                
                loader.load(path, (texture) => {
                    texture.wrapS = THREE.RepeatWrapping;
                    texture.wrapT = THREE.RepeatWrapping;
                    
                    // Crucial for PBR workflow:
                    // Color maps (diffuse) must be sRGB.
                    // Data maps (normal, roughness, etc.) must be Linear (NoColorSpace).
                    if (mapType === 'map') {
                        texture.colorSpace = THREE.SRGBColorSpace;
                    } else {
                        texture.colorSpace = THREE.NoColorSpace; 
                    }
                    
                    TextureCache[path] = texture;
                });
            }
        });
    }
}