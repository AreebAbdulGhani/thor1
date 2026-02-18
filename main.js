import * as THREE from 'three';
import { FilesetResolver, HandLandmarker, FaceLandmarker } from '@mediapipe/tasks-vision';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

// ===================================
// 1. SCENE & CAMERA
// ===================================
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);

// Tone Mapping
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

document.body.appendChild(renderer.domElement);

// ===================================
// 2. POST-PROCESSING (Subtle Glow)
// ===================================
const renderScene = new RenderPass(scene, camera);
const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.4,    // Intensity
    0.2,    // Radius
    0.85    // Threshold
);
const composer = new EffectComposer(renderer);
composer.addPass(renderScene);
composer.addPass(bloomPass);

// ===================================
// 3. VIDEO BACKGROUND
// ===================================
let videoElement = null;
let backgroundPlaneDim = { width: 1, height: 1 };

async function setupWebcam() {
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    videoElement = video;
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
        video.srcObject = stream;
        video.style.transform = 'scaleX(-1)';
        video.style.position = 'absolute';
        video.style.top = '0';
        video.style.left = '0';
        video.style.zIndex = '-2';
        video.style.opacity = '0';
        document.body.appendChild(video);
        await video.play();
        createVideoBackground(video);
    } catch (err) {
        console.error("Webcam error:", err);
    }
}
setupWebcam();

function createVideoBackground(video) {
    const tex = new THREE.VideoTexture(video);
    tex.colorSpace = THREE.SRGBColorSpace;
    const aspect = video.videoWidth / video.videoHeight;
    const screenAspect = window.innerWidth / window.innerHeight;
    const dist = 100;
    const vFOV = THREE.MathUtils.degToRad(camera.fov);
    const h = 2 * Math.tan(vFOV / 2) * dist;
    const w = h * screenAspect;
    const bg = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, depthTest: false, depthWrite: false })
    );
    bg.position.z = -dist;
    bg.renderOrder = -1;
    camera.add(bg);
    scene.add(camera);

    const d2 = 10;
    const h2 = 2 * Math.tan(vFOV / 2) * d2;
    const w2 = h2 * screenAspect;
    backgroundPlaneDim = { width: w2, height: h2 };
}

// ===================================
// 4. MEDIAPIPE (HANDS + FACE)
// ===================================
let handLandmarker;
let faceLandmarker;
let lastVideoTime = -1;
const TIP_INDICES = [4, 8, 12, 16, 20];

async function setupMediaPipe() {
    const vision = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.0/wasm");
    
    // Hands
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
            modelAssetPath: `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
            delegate: "GPU"
        },
        runningMode: "VIDEO",
        numHands: 2
    });

    // Face
    faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
            modelAssetPath: `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
            delegate: "GPU"
        },
        runningMode: "VIDEO",
        numFaces: 1
    });
}
setupMediaPipe();

// ===================================
// 5. LIGHTNING ENGINE (VISUALS)
// ===================================

const lightningMat = new THREE.MeshBasicMaterial({
    color: 0x88ccff, // Electric Blue
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide
});

// ------------------------------------------------------------------
// SPARK SYSTEM (Polished)
// ------------------------------------------------------------------
function createSparkTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.4, 'rgba(100, 200, 255, 0.5)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 32);
    const tex = new THREE.CanvasTexture(canvas);
    return tex;
}

class SparkSystem {
    constructor(maxSparks = 1200) {
        this.maxSparks = maxSparks;
        this.positions = new Float32Array(maxSparks * 3);
        this.velocities = []; 
        this.lifetimes = new Float32Array(maxSparks);
        this.activeCount = 0;

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
        
        const mat = new THREE.PointsMaterial({
            color: 0xffffff,
            size: 0.8,
            map: createSparkTexture(),
            blending: THREE.AdditiveBlending,
            transparent: true,
            opacity: 1.0,
            depthWrite: false
        });

        this.mesh = new THREE.Points(geom, mat);
        scene.add(this.mesh);

        for(let i=0; i<maxSparks; i++) {
            this.velocities.push(new THREE.Vector3());
            this.lifetimes[i] = 0;
            this.positions[i*3] = 99999; 
        }
    }

    emit(pos, velocity, count = 10) {
        for(let i=0; i<count; i++) {
            let idx = -1;
            for(let j=0; j<this.maxSparks; j++) {
                if (this.lifetimes[j] <= 0) {
                    idx = j;
                    break;
                }
            }
            if (idx === -1) return;

            this.positions[idx*3] = pos.x + (Math.random()-0.5)*0.5;
            this.positions[idx*3+1] = pos.y + (Math.random()-0.5)*0.5;
            this.positions[idx*3+2] = pos.z;

            const speed = 0.5 + Math.random()*3.0;
            const spread = new THREE.Vector3((Math.random()-0.5), (Math.random()-0.5), (Math.random()-0.5)).multiplyScalar(1.5);
            this.velocities[idx].copy(velocity).multiplyScalar(0.15).add(spread).normalize().multiplyScalar(speed);
            
            this.lifetimes[idx] = 0.5 + Math.random() * 0.5; 
        }
    }

    update(dt) {
        for(let i=0; i<this.maxSparks; i++) {
            if (this.lifetimes[i] > 0) {
                this.lifetimes[i] -= dt; 
                this.velocities[i].y -= 9.8 * dt * 0.2; 
                this.velocities[i].multiplyScalar(0.95);

                this.positions[i*3] += this.velocities[i].x * dt * 10;
                this.positions[i*3+1] += this.velocities[i].y * dt * 10;
                this.positions[i*3+2] += this.velocities[i].z * dt * 10;
            } else {
                this.positions[i*3] = 99999;
            }
        }
        this.mesh.geometry.attributes.position.needsUpdate = true;
    }
}
const sparkSystem = new SparkSystem();

// ------------------------------------------------------------------
// EYE GLOW SYSTEM
// ------------------------------------------------------------------
function createGlowSprite() {
    const mat = new THREE.SpriteMaterial({
        map: createSparkTexture(), // Reuse the radial gradient
        color: 0x88ccff, // Electric Blue (Matches Lightning)
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        opacity: 0.9
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2, 2, 1); // Size of the glow
    sprite.visible = false;
    scene.add(sprite);
    return sprite;
}

const leftEyeGlow = createGlowSprite();
const rightEyeGlow = createGlowSprite();


// ------------------------------------------------------------------
// STROBOSCOPIC LIGHTNING
// ------------------------------------------------------------------
class LightningBolt {
    constructor(scene, depth = 0) {
        this.scene = scene;
        this.depth = depth;
        this.mesh = null;
        this.isActive = false;
        
        this.currentStart = new THREE.Vector3();
        this.currentEnd = new THREE.Vector3();
        this.timer = 0;
        this.strobeInterval = 0.04; 
        
        this.branches = [];
        if (depth < 2) {
            const count = depth === 0 ? 3 : 2;
            for(let i=0; i<count; i++) {
                this.branches.push(new LightningBolt(scene, depth + 1));
            }
        }
    }

    generatePath(start, end, displacement) {
        const path = [start, end];
        const iterations = this.depth === 0 ? 6 : 4; 

        for (let i = 0; i < iterations; i++) {
            const newPath = [];
            for (let j = 0; j < path.length - 1; j++) {
                const p1 = path[j];
                const p2 = path[j + 1];
                const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);

                mid.x += (Math.random() - 0.5) * displacement;
                mid.y += (Math.random() - 0.5) * displacement;
                mid.z += (Math.random() - 0.5) * displacement * 0.5;

                newPath.push(p1, mid);
            }
            newPath.push(path[path.length - 1]);
            path.length = 0;
            path.push(...newPath);
            displacement *= 0.55;
        }
        return path;
    }

    update(targetS, targetE, width, jitter, dt) {
        this.timer -= dt;
        
        if (this.timer <= 0 || !this.isActive) {
            this.currentStart.copy(targetS);
            this.currentEnd.copy(targetE);
            this.timer = this.strobeInterval * (0.8 + Math.random()); 
            
            const points = this.generatePath(this.currentStart, this.currentEnd, jitter);
            
            if (this.mesh) {
                this.scene.remove(this.mesh);
                this.mesh.geometry.dispose();
            }

            const curve = new THREE.CatmullRomCurve3(points);
            const geom = new THREE.TubeGeometry(curve, points.length * 2, width, 4, false);
            
            this.mesh = new THREE.Mesh(geom, lightningMat);
            this.scene.add(this.mesh);
            this.isActive = true;
        } else {
            if (this.mesh) {
                this.mesh.position.set(
                    (Math.random()-0.5)*0.1, 
                    (Math.random()-0.5)*0.1, 
                    (Math.random()-0.5)*0.1
                );
            }
        }

        if (this.depth < 2) {
            this.branches.forEach(b => {
                if (Math.random() < 0.35) {
                    const bStart = this.currentStart.clone().lerp(this.currentEnd, 0.2 + Math.random()*0.6);
                    const randomDir = new THREE.Vector3((Math.random()-0.5), (Math.random()-0.5), (Math.random()-0.5)).normalize();
                    const bEnd = bStart.clone().add(randomDir.multiplyScalar(3.0)); 
                    
                    b.update(bStart, bEnd, width * 0.5, jitter * 1.0, dt);
                } else {
                    b.hide();
                }
            });
        }
    }

    hide() {
        if (this.mesh) this.mesh.visible = false;
        this.isActive = false;
        this.branches.forEach(b => b.hide());
    }
}

// Pools
const bolts = [];
for(let i=0; i<10; i++) bolts.push(new LightningBolt(scene, 0));

// Eye-to-Hand Connectors (Energy Transfer)
const energyBolts = [];
for(let i=0; i<4; i++) energyBolts.push(new LightningBolt(scene, 0));

const chaosBolts = [];
for(let i=0; i<30; i++) chaosBolts.push(new LightningBolt(scene, 1));
let chaosIndex = 0;

function spawnChaos(start, end, width, jitter, dt) {
    const b = chaosBolts[chaosIndex];
    b.update(start, end, width, jitter, dt);
    chaosIndex = (chaosIndex + 1) % chaosBolts.length;
}


// Main Loop
const fingerHistory = new Array(10).fill(null);
let lastTime = performance.now();

function animate() {
    requestAnimationFrame(animate);
    
    const now = performance.now();
    const dt = Math.min((now - lastTime) / 1000, 0.1); 
    lastTime = now;

    // Reset visibility
    bolts.forEach(b => b.hide());
    chaosBolts.forEach(b => b.hide());
    energyBolts.forEach(b => b.hide());
    
    // Default hiding glow
    leftEyeGlow.visible = false;
    rightEyeGlow.visible = false;
    
    sparkSystem.update(dt);
    
    let eyePositions = [];

    if (videoElement && videoElement.readyState >= 2) {
        
        if (videoElement.currentTime !== lastVideoTime) {
            lastVideoTime = videoElement.currentTime;
            
            // 1. Detect Face
            if (faceLandmarker) {
                const faceResults = faceLandmarker.detectForVideo(videoElement, performance.now());
                if (faceResults.faceLandmarks && faceResults.faceLandmarks.length > 0) {
                    const landmarks = faceResults.faceLandmarks[0];
                    
                    const leftIris = landmarks[468];
                    const rightIris = landmarks[473];

                    if (leftIris && rightIris) {
                         const lPos = new THREE.Vector3(
                            (leftIris.x - 0.5) * backgroundPlaneDim.width,
                            -(leftIris.y - 0.5) * backgroundPlaneDim.height,
                            -10
                        );
                        const rPos = new THREE.Vector3(
                            (rightIris.x - 0.5) * backgroundPlaneDim.width,
                            -(rightIris.y - 0.5) * backgroundPlaneDim.height,
                            -10
                        );
                        eyePositions.push(lPos, rPos);

                        // Position Glow Sprites
                        leftEyeGlow.position.copy(lPos);
                        leftEyeGlow.visible = true;

                        rightEyeGlow.position.copy(rPos);
                        rightEyeGlow.visible = true;
                    }
                }
            }


            // 2. Detect Hands
            if (handLandmarker) {
                const results = handLandmarker.detectForVideo(videoElement, performance.now());

                if (results.landmarks) {
                    for (let handIdx = 0; handIdx < results.landmarks.length; handIdx++) {
                        const landmarks = results.landmarks[handIdx];
                        const handOffset = handIdx * 5;

                        // Get Wrist for connection
                        const wrist = landmarks[0];
                        const wristPos = new THREE.Vector3(
                            (wrist.x - 0.5) * backgroundPlaneDim.width,
                            -(wrist.y - 0.5) * backgroundPlaneDim.height,
                            -10
                        );

                        // Connect Eyes to Hands (Energy Transfer)
                        if (eyePositions.length > 0) {
                            const eyeIdx = handIdx % 2; 
                            const source = eyePositions[eyeIdx]; // Glow center
                            
                            // Visualize energy flowing FROM eye TO hand
                            if (Math.random() < 0.25) {
                                energyBolts[handIdx].update(source, wristPos, 0.05, 0.8, dt);
                            }
                        }

                        TIP_INDICES.forEach((tipIdx, fingerIdx) => {
                            const globalIdx = handOffset + fingerIdx;
                            if (globalIdx >= 10) return;

                            const mark = landmarks[tipIdx];
                            const x = (mark.x - 0.5) * backgroundPlaneDim.width;
                            const y = -(mark.y - 0.5) * backgroundPlaneDim.height;
                            const pos = new THREE.Vector3(x, y, -10);

                            let velocity = new THREE.Vector3();
                            if (fingerHistory[globalIdx]) velocity.subVectors(pos, fingerHistory[globalIdx]);
                            fingerHistory[globalIdx] = pos.clone();
                            const speed = velocity.length();

                            const mainBolt = bolts[globalIdx];

                            if (speed > 1.2) {
                                // BURST
                                const dest = pos.clone().add(new THREE.Vector3((Math.random()-0.5)*12, (Math.random()-0.5)*12, 0));
                                mainBolt.update(pos, dest, 0.2, 2.0, dt); 
                                
                                sparkSystem.emit(pos, velocity, 5);

                                for(let k=0; k<3; k++) {
                                    const s = pos.clone();
                                    const e = s.clone().add(new THREE.Vector3((Math.random()-0.5)*8, (Math.random()-0.5)*8, 0));
                                    spawnChaos(s, e, 0.08, 1.2, dt);
                                }

                            } else if (speed > 0.3) {
                                // SLASH
                                const tailLen = 6 + speed * 4;
                                const tail = pos.clone().sub(velocity.normalize().multiplyScalar(tailLen));
                                tail.add(new THREE.Vector3((Math.random()-0.5)*2, (Math.random()-0.5)*2, 0));
                                mainBolt.update(pos, tail, 0.15, 0.8, dt);
                                
                                sparkSystem.emit(pos, velocity, 2);
                                
                            } else {
                                // IDLE
                                if (Math.random() < 0.6) {
                                    const end = pos.clone().add(new THREE.Vector3((Math.random()-0.5)*3, (Math.random()-0.5)*3, 0));
                                    mainBolt.update(pos, end, 0.12, 0.4, dt);
                                }
                            }
                        });
                    }
                }
            }
        }
    }

    composer.render();
}
animate();

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
});
